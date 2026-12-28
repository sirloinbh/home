# Harden the app containers (#69)

## What changed

- `compose.yaml`: the API and web containers run with a read-only root filesystem and only the listed tmpfs paths; all three drop every capability except the ones they need and cannot gain privileges. The same settings as the other apps.

## Tests

CI builds the images but does not start the compose stack, so the settings are first exercised by the deploy.
