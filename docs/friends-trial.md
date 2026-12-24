# Temporary friends trial

Use an isolated marketplace demo containing only synthetic test data. Never use a production stack or real passwords. Run bash scripts/demo.sh --marketplace, then bash scripts/share-friends.sh --share from Git Bash with Docker Desktop and OpenSSL. This explicit command creates an Internet-facing temporary Cloudflare Quick Tunnel to a password-protected customer gateway, never to the admin, Expo development server or raw API port. The browser uses the temporary HTTPS origin. The laptop must stay awake.

Share the printed trycloudflare.com URL with trusted testers. Send the guest password separately. After the browser prompt, use Profile to register a unique example.invalid address. The local platform dashboard shows signup counts. The demo has no real email or SMS delivery, no verified phone access and no live transactions. Registration data persists in the marketplace database. Treat the access password as temporary. Stop with Ctrl+C or docker stop followed by the printed tunnel container name. Verify it stopped with docker ps. A new run generates new credentials.

The --check command is only for an isolated CI demo. It creates a synthetic member and never launches cloudflared.
