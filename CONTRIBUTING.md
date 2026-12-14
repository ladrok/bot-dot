# Contributing to botdot

[Report security problems privately](SECURITY.md). For other changes, start with a GitHub issue. Follow the [Code of Conduct](CODE_OF_CONDUCT.md).

## Run and test

Use Node.js 22.13 or newer. No packages to install.

```bash
npm start    # Open the printed sign-up link on localhost:4747
make lint
make test
```

Run both checks before submitting. If you change what an install runs, also run `make installer-test` and `make install-real` on Linux. See `make help` for platform checks and the [development guide](docs/development.md) for setup.

## Submit a change

1. Branch from `main`. Keep one issue per pull request.
2. Add a test that fails without your change.
3. Use [botdot's vocabulary](CONTEXT.md). Translate interface text and add a [What's new note](whats-new/README.md) for visible changes.
4. Document [API changes](docs/api.md) and record [architecture decisions](docs/adr/README.md).
5. Follow the [local review steps](AGENTS.md#agent-workflow) before committing. Open a pull request against `main` with `Closes #123` for your issue. Explain what changed, how you tested it and what you couldn't check.
