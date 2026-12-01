# Arkesel transactional API support evidence

Read-only production evidence observed December 1, 2026. The outbox and worker were enabled, the database policy was active, a recent heartbeat and signing evidence were present, and the API sender check showed approval with no outstanding-document flag. The approved sender spelling is `MYSTERY HUB`.

| UTC request time | Event | Observation | Body |
|---|---|---|---|
| 2026-12-01 16:34:59.505 | Order delivered | HTTP 422, `VALIDATION_FIELD:message`, no provider message ID recorded | 120 printable ASCII characters, one segment |
| 2026-12-01 14:47:22.782 | Order processing | HTTP 422, `VALIDATION_FIELD:message`, no provider message ID recorded | 113 printable ASCII characters, one segment |
| 2026-12-01 13:06:02.096 | Delivery attention | Provider message ID recorded and state delivered | 112 printable ASCII characters, one segment |

All three were live API attempts with the same sender. The current parser sets `VALIDATION_FIELD:message` only from a structured field path or an exact required-field sentence. It does not preserve provider prose. There is no recorded provider correlation ID or per-attempt credit evidence for the rejected calls. The founder's successful bulk portal campaign is separate from these API requests. The evidence establishes field-level rejection and some real API success. It does not identify the rejected content rule or provider configuration.

## Sanitized request shape

`POST https://sms.arkesel.com/api/v2/sms/send`, with `api-key: [redacted]`, `Content-Type: application/json` and `Accept: application/json`.

```json
{
  "sender": "MYSTERY HUB",
  "message": "[rendered single-segment transactional order text; customer content withheld]",
  "recipients": ["233XXXXXXXXX"],
  "sandbox": false,
  "callback_url": "https://mysteryhub-api.onrender.com/api/sms/arkesel/callback"
}
```

The redacted recipient placeholder is not a usable destination. The request uses a string array of international numbers without a plus, ordinary string content, a boolean sandbox value and an HTTPS callback. The v2.4.0 SEND_SMS schema supports this shape. It documents `use_case` for Nigerian traffic. No evidence supports changing Ghana routing, sender spacing, encoding or the payload. [Arkesel v2.4.0 specification](https://developers.arkesel.com/spec/api_spec.v2.4.0.yaml)

## Email draft

**To** support@arkesel.com  
**Subject** Field-level HTTP 422 on approved MYSTERY HUB SMS API sender

Hello Arkesel Support,

Please trace our POST /api/v2/sms/send requests at 2026-12-01 16:34:59.505 UTC and 14:47:22.782 UTC for sender MYSTERY HUB. Both returned HTTP 422 with a validation error on the message field. Both were printable ASCII, one segment, and no message ID was returned. An API request at 13:06:02.096 UTC with the same sender returned a message ID and subsequently showed delivered. We can supply the attached sanitized request shape.

Can you confirm the validation rule and any account, template or network restriction that caused the rejection? Please confirm the provider-side correlation ID, whether any credits were consumed, and the approved process for testing processing and delivery copy against a single consented device.

Thank you,  
Mystery Hub

## Bounded live verification after separate approval

Confirm the exact device and a one-attempt budget. Select test-only mode with one consented number and verify sender readiness, available credit, callback signing and the review/cutoff state. Through the existing reviewed Admin SMS workflow, queue one approved transactional template for one eligible controlled order or use the existing single-device sender test with the same sanitized transactional text. Only that request may be submitted. Preserve its safe UTC timestamp, field classification, and provider message ID if returned. Record API acceptance, provider delivery report, and handset receipt separately. Stop on rejection, uncertainty or missing ID. Never replay old outbox rows or turn off suppression for this check.

New externally collected orders require per-order buyer permission, immutable attestation and actual supplier evidence. Their automatic lane also requires separate `ARKESEL_ASSISTED_TRANSACTIONAL_ENABLED=true` and an approved new-order UTC cutoff in `ARKESEL_ASSISTED_TRANSACTIONAL_START_AT`. Original automatic gates, cutoff, signing checks, budget and opt-outs still apply.
