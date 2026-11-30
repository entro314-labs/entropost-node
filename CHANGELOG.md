# Changelog

All notable changes to this library are documented in this file.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Added

- First public release of the client for the Entropost transactional email API:
  send, batch (up to 100), scheduled sends and cancel, read and list the send
  log, verify webhooks (Standard Webhooks signatures).
- `@entropost/node/nodemailer`: a Nodemailer transport that sends through the
  API. Needs `nodemailer` 9 or later.
- `@entropost/node/authjs`: an Auth.js email provider. Needs `@auth/core` 0.41
  or later.
- React Email: pass `react` instead of `html` (`@react-email/render` 1 or 2).
