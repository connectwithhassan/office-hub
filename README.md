# OfficeHub v2 — WhatsApp-Style Communication Suite (Calls + Voice Notes + Docs + Links + SaaS)

## 1. Local Computer Par Run Karne ka Tareeqa
Root folder mein:
```bash
npm run setup
npm run dev
```
Browser mein kholein: **http://localhost:5173**
- **Email:** `admin@office.com`
- **Password:** `admin123`

## 2. Live Internet (VPS + Domain + HTTPS) Par Chalane ka Tareeqa
WebRTC Audio/Video Calls aur Microphone ke liye live internet par **HTTPS domain** zaroori hota hai:
1. VPS par code upload kar ke `docker compose up -d --build` chalayein.
2. `vps-nginx.conf` ko Nginx mein lagayein aur `certbot --nginx -d chat.yourdomain.com` se free SSL lagayein.
3. Ab aapki Website (`https://chat.yourdomain.com`), Windows Desktop App (`npm run desktop:pack`), aur Android APK (`npx cap add android && npx cap sync`) sab main internet par ek hi server se connect honge.
