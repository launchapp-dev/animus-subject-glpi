# animus-subject-glpi

GLPI ticket subject backend for Animus.

## Install

```bash
animus plugin install launchapp-dev/animus-subject-glpi --signature-policy strict
```

## Configuration

Required environment:

- `GLPI_BASE_URL`, for example `https://glpi.example.com/apirest.php`
- `GLPI_USER_TOKEN`

Optional environment:

- `GLPI_APP_TOKEN`
- `GLPI_QUERY` applies a local text query to list calls.
- `GLPI_ENTITY_ID` and `GLPI_CATEGORY_ID` provide create defaults.
- `GLPI_READY_STATUS_ID`, `GLPI_IN_PROGRESS_STATUS_ID`,
  `GLPI_BLOCKED_STATUS_ID`, `GLPI_DONE_STATUS_ID`, and
  `GLPI_CANCELLED_STATUS_ID` map GLPI statuses to Animus statuses.
- `GLPI_HIGH_PRIORITY_ID`, `GLPI_MEDIUM_PRIORITY_ID`, and
  `GLPI_LOW_PRIORITY_ID` map GLPI priorities to Animus priority values.

## Subject Kind

This plugin serves `glpi.ticket` subjects. Subject ids are shaped as:

```text
glpi.ticket:42
```

The plugin reads and writes GLPI ticket name, content, status, priority,
urgency, impact, assigned user, entity, category, due date, and public follow-up
comments. Raw GLPI ticket metadata is preserved in `custom`.
