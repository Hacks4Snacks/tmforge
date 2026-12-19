"""One isolated GitHub Copilot SDK turn. Input is a prompt on stdin, output is NDJSON."""

import asyncio
import json
import os
import shutil
import signal
import sys
import tempfile


def emit(**fields):
    print(json.dumps(fields), flush=True)


async def respond(session, prompt):
    from copilot import SessionEventType

    streamed = False

    def event_received(event):
        nonlocal streamed
        if event.type != SessionEventType.ASSISTANT_MESSAGE_DELTA:
            return
        if event.data.delta_content and not event.data.parent_tool_call_id:
            streamed = True
            emit(text=event.data.delta_content)

    unsubscribe = session.on(event_received)
    try:
        reply = await session.send_and_wait(prompt, timeout=100)
        if not streamed and reply and reply.data.content:
            emit(text=reply.data.content)
    except (asyncio.CancelledError, TimeoutError):
        await session.abort()
        raise
    finally:
        unsubscribe()
        await session.disconnect()


async def run(prompt):
    from copilot import CopilotClient, RuntimeConnection
    from copilot.generated.rpc import PermissionDecisionReject

    executable = os.environ.get("TMFORGE_COPILOT_RUNTIME") or shutil.which("copilot")
    if not executable:
        emit(
            error="Install GitHub Copilot CLI or set TMFORGE_COPILOT_RUNTIME to its executable."
        )
        return

    def reject(request, invocation):
        return PermissionDecisionReject(feedback="Studio does not grant tool access.")

    with tempfile.TemporaryDirectory(prefix="tmforge-chat-") as folder:
        client = CopilotClient(
            mode="empty",
            working_directory=folder,
            base_directory=folder,
            connection=RuntimeConnection.for_stdio(path=executable),
        )
        if prompt is None:
            return
        async with client:
            if not (await client.get_auth_status()).isAuthenticated:
                emit(
                    error="Sign in with GitHub CLI (gh auth login) using an account with Copilot access."
                )
                return
            session = await client.create_session(
                on_permission_request=reject,
                streaming=True,
                working_directory=folder,
                available_tools=[],
                excluded_tools=["builtin:*", "mcp:*", "custom:*"],
                enable_config_discovery=False,
                skip_custom_instructions=True,
                enable_skills=False,
                enable_file_hooks=False,
                enable_host_git_operations=False,
                enable_session_store=False,
                enable_session_telemetry=False,
            )
            await respond(session, prompt)
    emit(done=True)


async def main():
    if sys.platform != "win32":
        asyncio.get_running_loop().add_signal_handler(
            signal.SIGTERM, asyncio.current_task().cancel
        )
    if sys.argv[1:] == ["--check"]:
        await run(None)
        return
    body = sys.stdin.buffer.read(65537)
    if not body.strip() or len(body) > 65536:
        emit(error="Invalid prompt length.")
        return
    async with asyncio.timeout(115):
        await run(body.decode("utf-8"))


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except asyncio.CancelledError:
        pass
    except ImportError:
        emit(
            error="Install the Studio Copilot SDK requirements in the selected Python environment."
        )
    except TimeoutError:
        emit(error="Copilot timed out. Try a smaller request.")
    except Exception:
        emit(
            error="Copilot request failed. Check the SDK, CLI version, GitHub sign-in and Copilot access."
        )
