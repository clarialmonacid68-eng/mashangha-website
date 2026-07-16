# Tencent SES Fixed-Domain Template Design

## Goal

Make the domestic Tencent SES account-action template acceptable to Tencent's
template review while preserving the existing verification and password-reset
routes.

## Decision

The template will render a fixed, reviewed domain:

```text
https://www.mshcode.com/{{link_path}}
```

The application will send the relative path without its leading slash, plus the
query string, in `link_path`. It will reject a configured SES-template email whose full link
does not use the configured template origin. This prevents a template variable
from becoming a complete, arbitrary URL.

## Boundaries

- The same template supports both `/verify?token=...` and
  `/reset-password?token=...`.
- Plain SES fallback emails retain the existing complete-link content.
- No production environment variable, service, database, DNS record, or
  deployment is changed in this work.
- The Guangzhou SES console template is resubmitted with the fixed domain and
  `{{link_path}}` only after the code change is covered by tests.
