# Isolated browser routing — staging only

Do not publish this directory or the repository. This overlay generator is intended for a dedicated staging build, never main production. Generate from reviewed candidate checkout; no credentials on command line. Supply a locally stored publishable/anon key, never service_role. Use new dedicated HTTPS hostname ending .test, private DNS or hosts file, dedicated browser profile. A .test name is reserved for testing, not proof of network isolation.

```bash
python3 deploy/owned-server/generate-stage-config.py --source /srv/a4/candidate --output /srv/a4/overlays-new --origin https://a4-stage.test --public-key-file /run/secrets/stage-public-key
```

Overlay only admin/config.js and kassa/config.js in separately reviewed staging webroot. The generator fails if source routing anchors change. It removes known fallback hosts and routes Supabase directly through same-origin gateway. It retains cashier record_pos_sale_v2 bridge. Other modules may still have hardcoded endpoints; do not assume overlays fully isolate the application. Review mobile-auth-route, service worker, push, marketplace, external links and all dynamic imports. Use fresh origin/profile; do not restore production IndexedDB/localStorage.

Nginx must proxy /api/v1/ to local HUB API and /auth/v1/, /rest/v1/, /storage/v1/, /realtime/v1/, /functions/v1/ to isolated local Supabase gateway. Configure websocket upgrade for realtime. Do not expose Supabase Studio/admin ports. TLS via locally trusted CA, private access/VPN. Enforce Content-Security-Policy connect-src 'self' wss://a4-stage.test; review other resource directives and dependencies before opening UI. Block outgoing connections at VM/container firewall, permitting only explicitly approved local destinations. CSP is defense in depth, not the sole security boundary. Do not enable external webhooks, email, push, Jarvis, MoySklad or live intake.

Test with synthetic accounts only: login, refresh, failed local gateway (no cloud failover), cashier queue and duplicate protection, production file upload and realtime. Inspect browser network log and server egress. No Nginx config is installed by this patch; no actual Supabase instance provisioned.
