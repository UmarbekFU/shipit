# shipit 🚀

**The deployment tool for teams of 1–5.**

No Kubernetes. No Terraform. No 200 lines of YAML.

`shipit deploy` takes your Dockerfile (or detects your stack), deploys to a cheap VPS, sets up SSL, configures your domain, runs health checks, and does zero-downtime deploys.

Like Heroku — but you own the server.
Like Kamal — but simpler.

---

## Quick start

```bash
npm install -g shipit-deploy

cd your-app/
shipit init     # wizard: creates shipit.yml + Dockerfile
shipit deploy   # deploy to your VPS
```

That's it. SSL is automatic. Zero downtime is automatic.

---

## What it does

```
$ shipit deploy

  🚀 shipit — deploy without the drama

✓ myapp → myapp.example.com
✓ Connected to root@123.456.789.0
✓ Server ready
✓ Code uploaded
  Building image...
✓ Built myapp:a1b2c3d
✓ Container healthy
✓ Traffic switched
✓ Old container stopped

✓ Deployed successfully!

┌──────────────────────────────────────────┐
│  URL:    https://myapp.example.com       │
│  Slot:   green                           │
│  Image:  myapp:a1b2c3d                   │
│                                          │
│  shipit logs    — view logs              │
│  shipit status  — check status           │
│  shipit rollback — undo this deploy      │
└──────────────────────────────────────────┘
```

---

## Configuration

Create `shipit.yml` in your project root (or run `shipit init`):

```yaml
app: myapp
server: root@YOUR_SERVER_IP
domain: myapp.example.com
port: 3000              # port your app listens on inside the container
health_check: /health   # optional — path to poll before switching traffic

env:
  DATABASE_URL: postgres://user:pass@localhost/mydb
  SECRET_KEY: your-secret-here
  NODE_ENV: production
```

That's the whole config file.

---

## How it works

### First deploy
1. SSHs into your VPS
2. Installs Docker + Caddy if not present (auto-bootstraps)
3. Opens ports 80 + 443 in the firewall
4. Uploads your code, builds the Docker image on the server
5. Starts the container, runs health checks
6. Configures Caddy → SSL via Let's Encrypt kicks in

### Every deploy after that (zero downtime)
```
Old: [blue container] ← Caddy ← internet
                ↓
New container starts (green slot)
Health check passes
Caddy swaps upstream: green now serves traffic
Blue container stops

New: [green container] ← Caddy ← internet
```

Caddy config reloads are atomic and zero-downtime. No dropped requests.

### Rollback
```bash
shipit rollback
```
Restarts the previous container, swaps Caddy back, done. Takes ~5 seconds.

---

## Stack detection

If you don't have a Dockerfile, `shipit init` detects your stack and generates one:

| Detected by | Stack | Start command |
|---|---|---|
| `package.json` | Node.js | `npm start` |
| `requirements.txt` / `pyproject.toml` | Python | `gunicorn app:app` |
| `go.mod` | Go | compiled binary |
| `Gemfile` | Ruby | `rails server` |
| `index.html` | Static | nginx |

You can always edit the generated Dockerfile.

---

## Commands

```bash
shipit init              # Set up project (shipit.yml + Dockerfile)
shipit deploy            # Deploy to production
shipit deploy --skip-build  # Re-deploy without rebuilding image
shipit logs              # Show last 100 log lines
shipit logs -f           # Stream logs live
shipit status            # Show what's running, HTTP status, last deploy time
shipit rollback          # Revert to previous deployment
```

---

## Server requirements

Any cheap VPS running Ubuntu/Debian (≥ 20.04):
- [Hetzner](https://hetzner.com) — €4/mo
- [DigitalOcean](https://digitalocean.com) — $6/mo
- [Vultr](https://vultr.com) — $6/mo

SSH access required. shipit installs everything else automatically.

---

## FAQ

**Q: Does it need a Docker registry?**
No. shipit uploads your code directly and builds the image on the server. No registry, no credentials to manage.

**Q: What about secrets / .env?**
Put them in `shipit.yml` under `env:`. They become Docker environment variables. Don't commit `shipit.yml` to git if it contains secrets — add it to `.gitignore`.

**Q: Multiple apps on one server?**
Yes. Each app gets its own slots (blue/green) on dedicated ports (7001/7002 per app pair). Caddy routes by domain.

**Q: What if the health check fails?**
The new container is stopped, the old one keeps running. Zero impact to users.

**Q: Can I use a private Docker registry?**
Not yet — planned for v0.2.

---

## Development

```bash
git clone ...
cd shipit
npm install
npm run dev -- init   # run via tsx (no build step)
npm run build         # compile to dist/
```

---

MIT License
