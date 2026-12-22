# Contributing

Thanks for your interest in improving open-cloudflare.

## Development

- Node.js >= 22, no npm dependencies.
- Run `npm test` before opening a pull request.
- Keep the CLI interface and JSON output stable unless the change is explicitly about them.

## Pull requests

- Keep each pull request focused on one change.
- Describe what changed and how you verified it.
- Sign off every commit to certify the Developer Certificate of Origin 1.1
  (https://developercertificate.org/):

  ```sh
  git commit -s
  ```

  By signing off you confirm you have the right to submit the contribution
  under the project's MIT license.

## Do not submit

- Real credentials, cookies, tokens, browser profiles, or captured request/response bodies.
- Test fixtures containing data from systems you are not authorized to share.
- Changes that remove the authorization boundary or weaken default file permissions.

## Security issues

Do not open public issues for vulnerabilities. Follow [SECURITY.md](SECURITY.md).
