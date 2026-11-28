# Deploy Laytons Taxi

The website, the API, and the live trip connection run as one process. Caddy serves them on HTTPS. The iPhone app stops asking for an address once a TestFlight build is made with that same address.

## Server

Use Ubuntu 24.04. Open ports 22, 80, and 443. Point a domain name at the server’s public IP before installing, for example `taxi.example.com`.

On the server, clone the private repository and install:

```bash
sudo mkdir -p /opt/laytons-taxi
sudo chown "$USER" /opt/laytons-taxi
git clone https://github.com/nsctechsol/Laytons-Taxi-App.git /opt/laytons-taxi
cd /opt/laytons-taxi
sudo bash deploy/install.sh taxi.example.com
```

Replace `taxi.example.com` with the real name. Re-run the same command after a later `git pull` to update the server. The database in `data/` and the photos in `uploads/` are left in place.

## iPhone

In the GitHub repository, open Settings → Secrets and variables → Actions → Variables, and add:

| Name | Value |
| --- | --- |
| `PUBLIC_URL` | `https://taxi.example.com` |

Then run the **iOS TestFlight** workflow on `main`. That build talks to the server directly and skips the address screen. Phones that already have an older build keep asking until this new build is installed.
