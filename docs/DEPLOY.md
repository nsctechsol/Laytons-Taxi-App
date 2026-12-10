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

## Text-message codes

Registration sends a 6-digit code by text. The page does not show the code. On the server, after the site is installed, run:

```bash
cd /opt/laytons-taxi
sudo bash deploy/set-sms.sh
```

Registration codes are sent by Firebase Phone Authentication. Create a Firebase project, turn on Phone sign-in, attach the Blaze billing plan, allow Canada under SMS region policy, and add `laytonstaxi.ca` as an authorized domain. Then run `sudo bash deploy/set-firebase.sh` and type the web app config from Project settings. Do not paste it into chat. Canada texts are about $0.01 each, and the first 10 texts each day are free. The script restarts the site.

## Announcement email

Office announcements are saved in the app and emailed from `info@laytonstaxi.ca`. On the server, after the site is installed:

```bash
cd /opt/laytons-taxi
sudo bash deploy/set-mail.sh
```

Press Enter to keep the Hostinger mail host, port 465, and `info@laytonstaxi.ca`. Type that mailbox password at the prompt. Do not paste it into chat. People with no email address on their account still see the message in the app.

## Office login

The dispatch office is at `/admin`. To replace the email or password, on the server:

```bash
cd /opt/laytons-taxi
sudo bash deploy/set-admin.sh
```

Type the new email and password at the prompts. Do not paste them into chat. The old office session is signed out.

## iPhone

In the GitHub repository, open Settings → Secrets and variables → Actions → Variables, and add:

| Name | Value |
| --- | --- |
| `PUBLIC_URL` | `https://taxi.example.com` |

Then run the **iOS TestFlight** workflow on `main`. If `PUBLIC_URL` is empty, the build uses `https://laytonstaxi.ca`. That build talks to the server directly and skips the address screen. Phones that already have an older build keep asking until this new build is installed.
