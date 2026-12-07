# Slack app manifest template

Replace only the `YOUR-WORK-INBOX` display-name placeholders. Install the app in the approved workspace, invite its bot user to each configured public channel, and verify actual workspace membership and scopes. Socket Mode requires a separate app-level token with `connections:write`; that scope is not a bot OAuth scope and therefore is not listed in the manifest.

Provide credentials locally as `AGENT_STACK_SLACK_BOT_TOKEN` (`xoxb-…`) and `AGENT_STACK_SLACK_APP_TOKEN` (`xapp-…`). Never put either value in the manifest or `work-inbox.json`. Start the single foreground consumer with `node bin/inbox.mjs listen --profile work` after `init` and explicit `enable`. Stop it with Ctrl-C. Missed offline events are not promised to replay.

The default reaction intake needs only `reactions:read` and the `reaction_added` bot event. It reads the selected message and resolves its permalink; it does not post messages, so `chat:write` is not required.

## Optional approved public-channel bot intake

Keep every `botSources` entry disabled until its real sender schema, sender IDs, assignee field and reassignment semantics have been verified with a redacted event. For an approved bot posting in joined **public** channels, add these bot OAuth scopes separately:

- `channels:history`
- `reactions:read` (retain the default reaction intake scope)

Add `message.channels` to `settings.event_subscriptions.bot_events` alongside `reaction_added`, then enable only the verified source. No private-channel, DM, full-workspace scan, posting, or additional event scope is part of this template.
