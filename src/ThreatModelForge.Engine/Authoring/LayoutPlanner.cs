namespace ThreatModelForge.Engine
{
    using System;
    using System.Collections.Generic;
    using System.Linq;
    using System.Text.Json.Serialization;
    using ThreatModelForge.Editing;
    using ThreatModelForge.Model;
    using ThreatModelForge.Model.Abstracts;

    /// <summary>
    /// Plans initial rectangles from explicit containment, before a model has geometry.
    /// Unlike arrangement of an existing diagram, membership is never inferred from coordinates.
    /// </summary>
    public sealed class LayoutPlanner
    {
        private const int CanvasWidth = 1890;
        private const int CanvasHeight = 2090;
        private const int MaximumPasses = 12;
        private const int MaximumColumns = 6;
        private const int RouteWorkBudget = 100_000_000;
        private const int LabelWorkBudget = 72_000_000;
        private const int AspectWeight = 10;
        private const double PreferredAspect = 3;
        private static readonly LayoutOptions Metrics = new LayoutOptions();
        private static readonly LayoutOptions LabelClearance = new LayoutOptions { LabelHeight = Metrics.LabelHeight + 2 };

        private readonly string pageId;
        private readonly Node[] shapes;
        private readonly Node[] elements;
        private readonly Node[] groups;
        private readonly Node[] roots;
        private readonly (Flow Flow, Node Source, Node Target, int Width)[] links;
        private readonly Segment[] segments;
        private readonly int[][] neighbours;
        private readonly int trialLimit;
        private Column[] columns = Array.Empty<Column>();
        private (double Overflow, int Labels, double Penalty, int Crossings, double Length) best;
        private int trials;
        private bool compact;

        private LayoutPlanner(Page page)
        {
            this.pageId = page.Id;
            Dictionary<string, Node> nodes = new Dictionary<string, Node>(StringComparer.Ordinal);
            foreach (Shape shape in page.Boundaries.Concat(page.Elements))
            {
                if (shape == null || string.IsNullOrWhiteSpace(shape.Id) || shape.Name == null || shape.Name.Length > 4096
                    || !nodes.TryAdd(shape.Id, new Node(shape)))
                {
                    throw new ArgumentException("Layout requires unique shape IDs and names of at most 4096 characters.");
                }
            }

            HashSet<string> boundaries = page.Boundaries.Select(item => item.Id).ToHashSet(StringComparer.Ordinal);
            this.shapes = nodes.Values.ToArray();
            this.elements = page.Elements.Select(item => nodes[item.Id]).ToArray();
            foreach (Node node in this.shapes)
            {
                node.IsBoundary = boundaries.Contains(node.Shape.Id);
                if (node.Shape.ParentId is string parent)
                {
                    if (!boundaries.Contains(parent))
                    {
                        throw new ArgumentException($"Unknown parent boundary '{parent}' for '{node.Shape.Id}'.");
                    }

                    node.Parent = nodes[parent];
                }
            }

            foreach (Node node in this.shapes)
            {
                Node root = node;
                while (root.Parent != null)
                {
                    if (++node.Depth > boundaries.Count)
                    {
                        throw new ArgumentException($"Cyclic boundary hierarchy at '{node.Shape.Id}'.");
                    }

                    root = root.Parent;
                }

                node.Root = root;
            }

            this.groups = this.shapes.Where(node => node.IsBoundary)
                .OrderByDescending(node => node.Depth).ThenBy(node => node.Shape.Id, StringComparer.Ordinal).ToArray();
            foreach (Node group in this.groups)
            {
                group.Children = this.shapes.Where(node => node.Parent == group).OrderBy(node => node.Shape.Id, StringComparer.Ordinal).ToArray();
            }

            this.roots = this.shapes.Where(node => node.Parent == null)
                .OrderByDescending(node => node.IsBoundary).ThenBy(node => node.Shape.Id, StringComparer.Ordinal).ToArray();
            for (int index = 0; index < this.roots.Length; index++)
            {
                this.roots[index].Index = index;
            }

            HashSet<string> ids = new HashSet<string>(nodes.Keys, StringComparer.Ordinal);
            this.links = new (Flow, Node, Node, int)[page.Flows.Count];
            for (int index = 0; index < page.Flows.Count; index++)
            {
                Flow flow = page.Flows[index];
                if (flow == null || string.IsNullOrWhiteSpace(flow.Id) || !ids.Add(flow.Id) || flow.Name == null || flow.Name.Length > 4096
                    || flow.SourceId == null || !nodes.TryGetValue(flow.SourceId, out Node? source) || source.IsBoundary
                    || flow.TargetId == null || !nodes.TryGetValue(flow.TargetId, out Node? target) || target.IsBoundary)
                {
                    throw new ArgumentException("Layout requires unique flow IDs, labels of at most 4096 characters and two components on the same page.");
                }

                this.links[index] = (flow, source, target, flow.Name.Length * Metrics.LabelCharacterWidth);
            }

            // Parallel handoffs share geometry, not labels. Count each directed segment once
            // and weight its crossings by multiplicity without merging any authored flows.
            this.segments = this.links.Where(link => link.Source != link.Target)
                .GroupBy(link => (link.Source, link.Target))
                .Select(group => new Segment(group.Key.Source, group.Key.Target, group.Count())).ToArray();
            this.neighbours = this.roots.Select(root => this.segments
                .Where(edge => edge.Source.Root == root && edge.Target.Root != root)
                .Select(edge => edge.Target.Root.Index).Distinct().OrderBy(index => index).ToArray()).ToArray();

            // Bound work deterministically even for dense pages and user-requested restarts.
            int work = this.shapes.Length + (this.elements.Length * this.links.Length) + (this.segments.Length * this.segments.Length / 2);
            this.trialLimit = Math.Min(20_000, RouteWorkBudget / Math.Max(1, work));
        }

        private int Padding => this.compact ? 12 : 30;

        private int Header => this.compact ? 24 : 30;

        private int Gap => this.compact ? 42 : 110;

        private int GroupGap => this.compact ? 24 : 56;

        /// <summary>Generate a deterministic placement for each page, retaining the baseline for native comparison.</summary>
        /// <param name="pages">Independent pages with explicit shape parents and directed flows.</param>
        /// <param name="restarts">Number of additional seeded starting layouts, from zero to 64.</param>
        /// <param name="seed">Reproducible seed for additional layouts.</param>
        /// <returns>The best placements and, when restarts were requested, the original unseeded placements.</returns>
        public static (IReadOnlyList<Placement> Pages, IReadOnlyList<Placement>? Baseline) Generate(IReadOnlyList<Page> pages, int restarts, int seed)
        {
            ArgumentNullException.ThrowIfNull(pages);
            if (restarts < 0 || restarts > 64)
            {
                throw new ArgumentOutOfRangeException(nameof(restarts), "Layout restarts must be between 0 and 64.");
            }

            if (pages.Count == 0 || pages.Count > LayoutOperations.MaximumPages
                || pages.Any(page => page?.Id == null || page.Boundaries == null || page.Elements == null || page.Flows == null)
                || pages.Select(page => page.Id).Distinct(StringComparer.Ordinal).Count() != pages.Count
                || pages.Sum(page => (long)page.Elements.Count + page.Boundaries.Count) > LayoutOperations.MaximumElements
                || pages.Sum(page => (long)page.Flows.Count) > LayoutOperations.MaximumLines)
            {
                throw new ArgumentException($"Layout requires 1 to {LayoutOperations.MaximumPages} distinct pages with boundaries, elements and flows; " +
                    $"at most {LayoutOperations.MaximumElements} shapes and {LayoutOperations.MaximumLines} flows in total.");
            }

            Placement[] results = new Placement[pages.Count];
            List<Placement>? baseline = restarts == 0 ? null : new List<Placement>(pages.Count);
            for (int index = 0; index < pages.Count; index++)
            {
                LayoutPlanner planner = new LayoutPlanner(pages[index]);
                results[index] = planner.Search(restarts, seed, out Placement original);
                baseline?.Add(original);
            }

            return (results, baseline);
        }

        private Placement Search(int restarts, int seed, out Placement baseline)
        {
            this.Refine(null);
            baseline = this.Capture();
            var score = this.best;
            if (score.Overflow > 0)
            {
                // Dense nested diagrams need label-sized components rather than scaling
                // the entire canvas (which would also scale text and boundary headers).
                this.compact = true;
                this.Refine(null);
                if (this.best.CompareTo(score) < 0)
                {
                    baseline = this.Capture();
                    score = this.best;
                }
                else
                {
                    this.compact = false;
                }
            }

            Placement selected = baseline;
            Random random = new Random(seed);
            for (int attempt = 0; attempt < restarts; attempt++)
            {
                this.Refine(random);
                if (this.best.CompareTo(score) < 0)
                {
                    selected = this.Capture();
                    score = this.best;
                }
            }

            if (!this.compact || this.links.Length == 0)
            {
                return selected;
            }

            bool unchanged = selected == baseline;
            var original = this.RefineLabels(baseline);
            baseline = original.Layout;
            if (unchanged)
            {
                return baseline;
            }

            var alternative = this.RefineLabels(selected);
            return alternative.Overlaps > original.Overlaps ? baseline : alternative.Layout;
        }

        private void Refine(Random? random)
        {
            foreach (Node element in this.elements)
            {
                element.Width = this.compact ? Math.Clamp(element.LabelWidth + 26, 94, 190) : 190;
                element.Height = this.compact ? (element.LabelWidth > 164 ? 64 : 48) : 70;
            }

            this.Layer(random);
            foreach (Node group in this.groups)
            {
                Array.Sort(group.Children, (left, right) => string.CompareOrdinal(left.Shape.Id, right.Shape.Id));
                random?.Shuffle(group.Children);
                var bestGrid = (double.PositiveInfinity, double.PositiveInfinity, double.PositiveInfinity);
                group.Columns = 1;
                for (int count = 1; count <= Math.Min(group.Children.Length, MaximumColumns); count++)
                {
                    this.Pack(group, count, false);
                    var score = (Math.Max(0, group.Width + Metrics.OriginX - CanvasWidth) + Math.Max(0, group.Height + Metrics.OriginY - CanvasHeight),
                        group.Aspect, group.Width * group.Height);
                    if (score.CompareTo(bestGrid) < 0)
                    {
                        bestGrid = score;
                        group.Columns = count;
                    }
                }

                this.Pack(group, group.Columns, false);
            }

            // A dense initial grid can pin a high-degree node to the edge. Give
            // routing a starting pass, then use the full label-first score.
            if (this.compact)
            {
                this.Optimize(1, false);
            }

            this.Optimize(MaximumPasses, true);
        }

        private void Optimize(int passes, bool labels)
        {
            this.best = (double.PositiveInfinity, 0, 0, 0, 0);
            this.trials = this.trialLimit;
            this.Improve(labels);
            for (int pass = 0; pass < passes && this.trials > 0; pass++)
            {
                bool improved = false;
                foreach (Node group in this.groups)
                {
                    improved |= this.Reorder(group.Children, labels);
                    for (int count = 1; count <= Math.Min(group.Children.Length, MaximumColumns) && this.trials > 0; count++)
                    {
                        int previous = group.Columns;
                        if (count == previous)
                        {
                            continue;
                        }

                        group.Columns = count;
                        if (this.Improve(labels))
                        {
                            improved = true;
                        }
                        else
                        {
                            group.Columns = previous;
                        }
                    }
                }

                foreach (Column column in this.columns)
                {
                    improved |= this.Reorder(column.Items, labels);
                }

                if (!improved)
                {
                    break;
                }
            }
        }

        private bool Reorder(Node[] items, bool labels)
        {
            // Visit nearby swaps first, then longer moves. Never enumerate n! permutations.
            bool improved = false;
            for (int distance = 1; distance < items.Length && this.trials > 0; distance++)
            {
                for (int left = 0; left + distance < items.Length && this.trials > 0; left++)
                {
                    int right = left + distance;
                    (items[left], items[right]) = (items[right], items[left]);
                    if (this.Improve(labels))
                    {
                        improved = true;
                    }
                    else
                    {
                        (items[left], items[right]) = (items[right], items[left]);
                    }
                }
            }

            return improved;
        }

        private void Layer(Random? random)
        {
            int[] order = Enumerable.Range(0, this.roots.Length).ToArray();
            if (this.compact)
            {
                order = order.OrderBy(index => this.neighbours[index].Length).ToArray();
            }

            random?.Shuffle(order);
            int[] state = new int[order.Length];
            Stack<int> sorted = new Stack<int>();
            void Visit(int index)
            {
                state[index] = 1;
                int[] next = this.neighbours[index];
                if (random != null)
                {
                    next = (int[])next.Clone();
                    random.Shuffle(next);
                }

                foreach (int target in next)
                {
                    if (state[target] == 0)
                    {
                        Visit(target);
                    }
                }

                sorted.Push(index);
            }

            foreach (int index in order)
            {
                if (state[index] == 0)
                {
                    Visit(index);
                }
            }

            // Reverse finishing order gives the forward DAG after discarding back edges.
            int[] layers = new int[order.Length];
            foreach (int index in sorted)
            {
                state[index] = 2;
                foreach (int target in this.neighbours[index])
                {
                    if (state[target] != 2)
                    {
                        layers[target] = Math.Max(layers[target], layers[index] + 1);
                    }
                }
            }

            this.columns = this.roots.GroupBy(node => layers[node.Index]).OrderBy(group => group.Key)
                .Select(group => new Column(group.ToArray(), this.Gap)).ToArray();
            foreach (Column column in this.columns)
            {
                random?.Shuffle(column.Items);
            }

            foreach (var link in this.links)
            {
                int source = layers[link.Source.Root.Index];
                int target = layers[link.Target.Root.Index];
                int span = Math.Abs(source - target);
                if (span == 0)
                {
                    continue;
                }

                double gap = (link.Width - (2 * this.Padding) - ((span - 1) * (190 + (2 * this.Padding)))) / (double)span;
                for (int index = Math.Min(source, target); index < Math.Max(source, target); index++)
                {
                    this.columns[index].Gap = Math.Max(this.columns[index].Gap, Math.Min(420, gap));
                }
            }
        }

        private void Pack(Node group, int count, bool place)
        {
            double width = Math.Max(this.compact ? 94 : 190, group.LabelWidth);
            double y = this.Padding + this.Header;
            for (int start = 0; start < group.Children.Length; start += count)
            {
                int end = Math.Min(start + count, group.Children.Length);
                double rowHeight = 0;
                double rowWidth = 0;
                bool nested = false;
                for (int index = start; index < end; index++)
                {
                    Node child = group.Children[index];
                    rowHeight = Math.Max(rowHeight, child.Height);
                    rowWidth += child.Width + (index == start ? 0 : this.Gap);
                    nested |= child.IsBoundary;
                }

                width = Math.Max(width, rowWidth);
                if (place)
                {
                    double x = group.X + this.Padding;
                    double extra = this.compact ? (group.Width - (2 * this.Padding) - rowWidth) / (end - start + 1) : 0;
                    for (int index = start; index < end; index++)
                    {
                        Node child = group.Children[index];
                        x += extra;
                        child.X = x;
                        child.Y = group.Y + y + ((rowHeight - child.Height) / 2);
                        x += child.Width + this.Gap;
                    }
                }

                y += rowHeight;
                if (end < group.Children.Length)
                {
                    y += nested ? this.GroupGap : (this.compact ? 20 : 34);
                }
            }

            group.Width = width + (2 * this.Padding);
            group.Height = y + this.Padding;
        }

        private void Place()
        {
            foreach (Node group in this.groups)
            {
                this.Pack(group, group.Columns, false);
            }

            foreach (Column column in this.columns)
            {
                column.Width = 0;
                column.Height = -this.GroupGap;
                foreach (Node root in column.Items)
                {
                    int extra = root.IsBoundary ? 0 : 2 * this.Padding;
                    column.Width = Math.Max(column.Width, root.Width + extra);
                    column.Height += root.Height + extra + this.GroupGap;
                }
            }

            double top = Metrics.OriginY;
            for (int start = 0; start < this.columns.Length;)
            {
                int end = start;
                double x = Metrics.OriginX;
                double height = 0;
                while (end < this.columns.Length && (end == start || x + this.columns[end].Width <= CanvasWidth))
                {
                    Column column = this.columns[end++];
                    height = Math.Max(height, column.Height);
                    x += column.Width + column.Gap;
                }

                x = Metrics.OriginX;
                for (int index = start; index < end; index++)
                {
                    Column column = this.columns[index];
                    double y = top + ((height - column.Height) / 2);
                    foreach (Node root in column.Items)
                    {
                        int pad = root.IsBoundary ? 0 : this.Padding;
                        root.X = x + ((column.Width - root.Width) / 2);
                        root.Y = y + pad;
                        y += root.Height + (2 * pad) + this.GroupGap;
                    }

                    x += column.Width + column.Gap;
                }

                top += height + this.GroupGap;
                start = end;
            }

            for (int index = this.groups.Length - 1; index >= 0; index--)
            {
                Node group = this.groups[index];
                this.Pack(group, group.Columns, true);
            }
        }

        private bool Improve(bool checkLabels)
        {
            this.trials--;
            this.Place();
            double right = 0;
            double bottom = 0;
            double excess = 0;
            foreach (Node node in this.shapes)
            {
                right = Math.Max(right, node.X + node.Width);
                bottom = Math.Max(bottom, node.Y + node.Height);
                if (node.IsBoundary)
                {
                    excess += Math.Max(0, node.Aspect - PreferredAspect);
                }
            }

            // These are the leading terms of the score. A losing prefix cannot be
            // rescued by any number of avoided crossings or a shorter connector.
            double overflow = Math.Max(0, right - CanvasWidth) + Math.Max(0, bottom - CanvasHeight);
            if (overflow > this.best.Overflow)
            {
                return false;
            }

            int limit = overflow == this.best.Overflow ? this.best.Labels : int.MaxValue;
            int labels = checkLabels ? this.Obstructions(limit, null) : 0;
            if (labels > limit)
            {
                return false;
            }

            double penalty = AspectWeight * excess;
            var (crossings, length) = this.MeasureRoutes(labels == limit ? this.best.Penalty - penalty : double.PositiveInfinity);
            var candidate = (overflow, labels, crossings + penalty, crossings, length);
            if (candidate.CompareTo(this.best) >= 0)
            {
                return false;
            }

            this.best = candidate;
            return true;
        }

        private (int Crossings, double Length) MeasureRoutes(double ceiling)
        {
            int crossings = 0;
            double length = 0;
            for (int index = 0; index < this.segments.Length; index++)
            {
                Segment edge = this.segments[index];
                edge.Update();
                length += edge.Weight * (Math.Abs(edge.Dx) + Math.Abs(edge.Dy));
                for (int other = 0; other < index; other++)
                {
                    Segment prior = this.segments[other];
                    if (edge.Crosses(prior))
                    {
                        crossings += edge.Weight * prior.Weight;
                        if (crossings > ceiling)
                        {
                            return (int.MaxValue, double.PositiveInfinity);
                        }
                    }
                }
            }

            return (crossings, Math.Round(length, 3));
        }

        private int Obstructions(int limit, List<string>? warnings)
        {
            int count = 0;
            foreach (var link in this.links)
            {
                if (link.Width == 0)
                {
                    continue;
                }

                double x = (link.Source.CenterX + link.Target.CenterX) / 2;
                double y = (link.Source.CenterY + link.Target.CenterY) / 2;
                double half = link.Width / 2.0;
                foreach (Node node in this.elements)
                {
                    if (x - half < node.X + node.Width && node.X < x + half
                        && y - (Metrics.LabelHeight / 2.0) < node.Y + node.Height && node.Y < y + (Metrics.LabelHeight / 2.0))
                    {
                        warnings?.Add($"flow '{link.Flow.Id}' label overlaps {node.Shape.Id} in the straight-line layout");
                        if (++count > limit)
                        {
                            return count;
                        }
                    }
                }
            }

            return count;
        }

        private Placement Capture()
        {
            // The last trial can have lost. Materialize the accepted order, not its trial boxes.
            this.Place();
            return this.PlacementOf(this.best.Crossings, this.best.Length);
        }

        private Placement PlacementOf(int crossings, double length)
        {
            List<string> warnings = new List<string>();
            this.Obstructions(int.MaxValue, warnings);
            warnings.Sort(StringComparer.Ordinal);
            if (this.shapes.Any(node => node.X + node.Width > CanvasWidth || node.Y + node.Height > CanvasHeight))
            {
                warnings.Add($"canvas exceeds the tool's limit of {CanvasWidth}x{CanvasHeight} after wrapping; use page-local views without dropping model content");
            }

            return new Placement
            {
                Id = this.pageId,
                Boxes = this.shapes.ToDictionary(node => node.Shape.Id, node => new[] { node.X, node.Y, node.Width, node.Height }, StringComparer.Ordinal),
                Crossings = crossings,
                Length = length,
                Warnings = warnings,
            };
        }

        private (Placement Layout, int Overlaps) RefineLabels(Placement plan)
        {
            if (plan.Boxes.Values.Any(box => box[0] + box[2] > CanvasWidth || box[1] + box[3] > CanvasHeight))
            {
                return (plan, int.MaxValue);
            }

            // Use the same endpoint rounding, alias ordering and parallel lanes as apply.
            // Only the finalists pay for full label placement; never serialize a trial model.
            DrawingSurfaceModel surface = new DrawingSurfaceModel();
            foreach (Node node in this.shapes)
            {
                double[] box = plan.Boxes[node.Shape.Id];
                node.X = Math.Round(box[0]);
                node.Y = Math.Round(box[1]);
                node.Width = box[2];
                node.Height = box[3];
                if (!node.IsBoundary)
                {
                    Guid id = AuthoringSupport.DeterministicId(node.Shape.Id);
                    surface.Borders.Add(id, new StencilRectangle { Guid = id, Width = (int)node.Width, Height = (int)node.Height });
                }
            }

            foreach (var link in this.links)
            {
                Connector connector = new Connector
                {
                    Guid = AuthoringSupport.DeterministicId(link.Flow.Id),
                    SourceGuid = AuthoringSupport.DeterministicId(link.Flow.SourceId),
                    TargetGuid = AuthoringSupport.DeterministicId(link.Flow.TargetId),
                };
                DiagramElementHelper.SetName(connector, link.Flow.Name);
                surface.Lines.Add(connector.Guid, connector);
            }

            var components = this.elements.Select(node => (Node: node, Shape: (DrawingElement)surface.Borders[AuthoringSupport.DeterministicId(node.Shape.Id)])).ToArray();
            (int Count, long Area, int Tight, int Crossings, double Length) Measure(int crossings, double length)
            {
                foreach (var component in components)
                {
                    component.Shape.Left = (int)Math.Round(component.Node.X);
                    component.Shape.Top = (int)Math.Round(component.Node.Y);
                }

                DiagramGeometry.RerouteConnectors(surface);
                DiagramLabels.Deconflict(surface);
                IReadOnlyList<LabelOverlap> overlaps = DiagramLabels.Inspect(surface);

                // Native label centers round to integers. Leave a pixel above and below
                // clear labels for viewers that draw the fractional curve midpoint.
                int tight = overlaps.Count == 0 ? DiagramLabels.Inspect(surface, LabelClearance).Count : 0;
                return (overlaps.Count, overlaps.Sum(item => (long)item.Area), tight, crossings, length);
            }

            var original = Measure(plan.Crossings, plan.Length);
            if (original.Count == 0 && original.Tight == 0)
            {
                return (plan, 0);
            }

            this.ExpandGroups();
            var initial = this.MeasureRoutes(double.PositiveInfinity);
            var current = Measure(initial.Crossings, initial.Length);
            int attempts = Math.Min(2048, LabelWorkBudget / (this.links.Length * (this.links.Length + this.elements.Length)));
            Random random = new Random(0);
            for (int i = 0; i < attempts && (current.Count > 0 || current.Tight > 0); i++)
            {
                Node node = this.shapes[i % this.shapes.Length];
                bool horizontal = (i / this.shapes.Length) % 2 == 0;
                var (min, max) = this.FreeRange(node, horizontal);
                double delta = Math.Round(min + (random.NextDouble() * (max - min)));
                if (min >= max || delta == 0)
                {
                    continue;
                }

                node.Move(horizontal, delta);
                var routes = this.MeasureRoutes(initial.Crossings);
                if (routes.Crossings <= initial.Crossings)
                {
                    var candidate = Measure(routes.Crossings, routes.Length);
                    if (candidate.CompareTo(current) < 0)
                    {
                        current = candidate;
                        continue;
                    }
                }

                node.Move(horizontal, -delta);
            }

            return current.CompareTo(original) < 0
                ? (this.PlacementOf(current.Crossings, current.Length), current.Count)
                : (plan, original.Count);
        }

        private void ExpandGroups()
        {
            // Open up cramped nested boxes within the free part of each parent.
            // Translate each subtree as a unit so no membership can change.
            foreach (Node group in this.groups.Reverse())
            {
                foreach (bool horizontal in new[] { true, false })
                {
                    var (min, max) = this.FreeRange(group, horizontal);
                    double size = horizontal ? group.Width : group.Height;
                    double growth = Math.Min(max - min, (PreferredAspect * (horizontal ? group.Height : group.Width)) - size);
                    if (growth < 2)
                    {
                        continue;
                    }

                    double shift = Math.Round(growth * min / (max - min));
                    foreach (Node child in group.Children)
                    {
                        double center = horizontal ? child.CenterX - group.X : child.CenterY - group.Y;
                        child.Move(horizontal, shift + Math.Round(growth * center / size));
                    }

                    if (horizontal)
                    {
                        group.X += shift;
                        group.Width += growth;
                    }
                    else
                    {
                        group.Y += shift;
                        group.Height += growth;
                    }
                }
            }
        }

        private (double Min, double Max) FreeRange(Node node, bool horizontal)
        {
            Node? parent = node.Parent;
            double left = (parent?.X ?? 0) + this.Padding;
            double top = (parent?.Y ?? 0) + this.Padding + (parent == null ? 0 : this.Header);
            double right = (parent == null ? CanvasWidth : parent.X + parent.Width) - this.Padding;
            double bottom = (parent == null ? CanvasHeight : parent.Y + parent.Height) - this.Padding;
            foreach (Node sibling in parent?.Children ?? this.roots)
            {
                if (sibling == node)
                {
                    continue;
                }

                if (horizontal && sibling.Y < node.Y + node.Height && node.Y < sibling.Y + sibling.Height)
                {
                    if (sibling.X < node.X)
                    {
                        left = Math.Max(left, sibling.X + sibling.Width + this.Padding);
                    }
                    else
                    {
                        right = Math.Min(right, sibling.X - this.Padding);
                    }
                }
                else if (!horizontal && sibling.X < node.X + node.Width && node.X < sibling.X + sibling.Width)
                {
                    if (sibling.Y < node.Y)
                    {
                        top = Math.Max(top, sibling.Y + sibling.Height + this.Padding);
                    }
                    else
                    {
                        bottom = Math.Min(bottom, sibling.Y - this.Padding);
                    }
                }
            }

            double min = horizontal ? left - node.X : top - node.Y;
            double max = horizontal ? right - node.X - node.Width : bottom - node.Y - node.Height;
            return (min, max);
        }

        /// <summary>A displayed shape and its optional immediate enclosing boundary.</summary>
        public sealed class Shape
        {
            /// <summary>Gets the stable page-local identity.</summary>
            public string Id { get; init; } = string.Empty;

            /// <summary>Gets the displayed label, including any visible prefix.</summary>
            [JsonRequired]
            public string Name { get; init; } = string.Empty;

            /// <summary>Gets the enclosing boundary identity, or null at the page root.</summary>
            public string? ParentId { get; init; }
        }

        /// <summary>A directed connector whose identity is independent of its displayed label.</summary>
        public sealed class Flow
        {
            /// <summary>Gets the stable flow identity.</summary>
            public string Id { get; init; } = string.Empty;

            /// <summary>Gets the source component identity.</summary>
            public string SourceId { get; init; } = string.Empty;

            /// <summary>Gets the target component identity.</summary>
            public string TargetId { get; init; } = string.Empty;

            /// <summary>Gets the full displayed label.</summary>
            [JsonRequired]
            public string Name { get; init; } = string.Empty;
        }

        /// <summary>A page's complete geometry input, without security properties or analysis.</summary>
        public sealed class Page
        {
            /// <summary>Gets the page identity.</summary>
            [JsonRequired]
            public string Id { get; init; } = string.Empty;

            /// <summary>Gets the explicitly nested boundaries.</summary>
            [JsonRequired]
            public IReadOnlyList<Shape> Boundaries { get; init; } = Array.Empty<Shape>();

            /// <summary>Gets the components and their immediate memberships.</summary>
            [JsonRequired]
            public IReadOnlyList<Shape> Elements { get; init; } = Array.Empty<Shape>();

            /// <summary>Gets the connectors on this page only.</summary>
            [JsonRequired]
            public IReadOnlyList<Flow> Flows { get; init; } = Array.Empty<Flow>();
        }

        /// <summary>Proposed geometry only. The native model still needs label and containment checks.</summary>
        public sealed class Placement
        {
            /// <summary>Gets the original page identity.</summary>
            public string Id { get; init; } = string.Empty;

            /// <summary>Gets the mapping from shape identity to [left, top, width, height].</summary>
            public IReadOnlyDictionary<string, double[]> Boxes { get; init; } = new Dictionary<string, double[]>();

            /// <summary>Gets the number of predicted straight-line crossings.</summary>
            public int Crossings { get; init; }

            /// <summary>Gets the total Manhattan connector length.</summary>
            public double Length { get; init; }

            /// <summary>Gets the preview warnings.</summary>
            public IReadOnlyList<string> Warnings { get; init; } = Array.Empty<string>();
        }

        private sealed class Node
        {
            public Node(Shape shape)
            {
                this.Shape = shape;
                this.Root = this;
                this.LabelWidth = shape.Name.Length * Metrics.LabelCharacterWidth;
            }

            public Shape Shape { get; }

            public int LabelWidth { get; }

            public Node? Parent { get; set; }

            public Node Root { get; set; }

            public Node[] Children { get; set; } = Array.Empty<Node>();

            public int Depth { get; set; }

            public int Index { get; set; }

            public int Columns { get; set; }

            public bool IsBoundary { get; set; }

            public double X { get; set; }

            public double Y { get; set; }

            public double Width { get; set; }

            public double Height { get; set; }

            public double CenterX => this.X + (this.Width / 2);

            public double CenterY => this.Y + (this.Height / 2);

            public double Aspect => Math.Max(this.Width, this.Height) / Math.Min(this.Width, this.Height);

            public void Move(bool horizontal, double delta)
            {
                this.X += horizontal ? delta : 0;
                this.Y += horizontal ? 0 : delta;
                foreach (Node child in this.Children)
                {
                    child.Move(horizontal, delta);
                }
            }
        }

        private sealed class Column
        {
            public Column(Node[] items, int gap)
            {
                this.Items = items;
                this.Gap = gap;
            }

            public Node[] Items { get; }

            public double Width { get; set; }

            public double Height { get; set; }

            public double Gap { get; set; }
        }

        private sealed class Segment
        {
            private double x;
            private double y;
            private double left;
            private double right;
            private double top;
            private double bottom;

            public Segment(Node source, Node target, int weight)
            {
                this.Source = source;
                this.Target = target;
                this.Weight = weight;
            }

            public Node Source { get; }

            public Node Target { get; }

            public int Weight { get; }

            public double Dx { get; private set; }

            public double Dy { get; private set; }

            public void Update()
            {
                this.x = this.Source.CenterX;
                this.y = this.Source.CenterY;
                this.Dx = this.Target.CenterX - this.x;
                this.Dy = this.Target.CenterY - this.y;
                this.left = Math.Min(this.x, this.Target.CenterX);
                this.right = Math.Max(this.x, this.Target.CenterX);
                this.top = Math.Min(this.y, this.Target.CenterY);
                this.bottom = Math.Max(this.y, this.Target.CenterY);
            }

            public bool Crosses(Segment other)
            {
                return this.left <= other.right && other.left <= this.right && this.top <= other.bottom && other.top <= this.bottom
                    && this.Source != other.Source && this.Source != other.Target && this.Target != other.Source && this.Target != other.Target
                    && this.Side(other.Source) != this.Side(other.Target) && other.Side(this.Source) != other.Side(this.Target);
            }

            private bool Side(Node node)
                => this.Dx * (node.CenterY - this.y) > this.Dy * (node.CenterX - this.x);
        }
    }
}
