# Certificates for the log shipper (H-21)

Put here, if your log server needs them, and name them in `.env` by their path
inside the container (`/certs/...`):

- `LOG_TLS_CA=/certs/ca.pem` — the certificate authority that signed your log
  server's certificate, when it is a private one.
- `LOG_TLS_CERT=/certs/client.pem` and `LOG_TLS_KEY=/certs/client-key.pem` — a
  client certificate, when your log server asks CIRKS to prove who it is.

Only the log-shipper container sees this folder, read only. Keep it apart from
`deploy/certs/`, which holds the web server's own key. See docs/INSTALL.md,
"Send the audit trail to your log server".
