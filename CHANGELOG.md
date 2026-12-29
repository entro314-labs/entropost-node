# Changelog

All notable changes to this library are documented in this file.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Added

- `verifyWebhook` knows `email.received`, the mail that reaches a hosted mailbox, with its own types
  `ReceivedWebhookEvent`, `ReceivedEmailData` and `ReceivedAttachment`.

### Changed

- `WebhookEvent` is now a union of `SendWebhookEvent` and `ReceivedWebhookEvent`. TypeScript code
  that reads a send's own fields, such as `event.data.recipient`, checks `event.type` first.

### Removed

- Automated test suite, test tooling and CI test steps.

## [0.2.0] - 2026-11-30

### Added

- First public release of the client for the Entropost transactional email API:
  send, batch (up to 100), scheduled sends and cancel, read and list the send
  log, verify webhooks (Standard Webhooks signatures).
- `@entro314labs/entropost/nodemailer`: a Nodemailer transport that sends through the
  API. Needs `nodemailer` 9 or later.
- `@entro314labs/entropost/authjs`: an Auth.js email provider. Needs `@auth/core` 0.41
  or later.
- React Email: pass `react` instead of `html` (`@react-email/render` 1 or 2).
