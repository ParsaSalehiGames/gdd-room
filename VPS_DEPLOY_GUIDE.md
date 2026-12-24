# GDD Room VPS Deployment Guide (راهنمای نصب روی سرور لینوکس)

Deploy GDD Room on an Ubuntu 22.04 / 24.04 VPS with Docker, automatic HTTPS via Caddy, multi-user authentication (`VPS_MODE=true`), RBAC, and daily backups.

> **Security note:** Set `ALLOW_PUBLIC_REGISTRATION=false` in your environment after creating the first admin account so only studio admins can provision new team accounts.

---

## 1. Prerequisites / پیش‌نیازها

- سرور اوبونتو (Ubuntu 22.04 یا 24.04) با حداقل 1GB RAM.
- یک دامنه یا زیردامنه (مثلاً `studio.yourdomain.com`) که رکورد `A` آن به IP سرور متصل باشد.
- باز بودن پورت‌های `22` (SSH)، `80` (HTTP) و `443` (HTTPS):

```bash
sudo ufw allow 22/tcp
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw allow 443/udp
sudo ufw enable
```

---

## 2. Install Docker & Docker Compose on Ubuntu / نصب داکر

```bash
sudo apt-get update
sudo apt-get install -y ca-certificates curl gnupg

sudo install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/ubuntu/gpg | sudo gpg --dearmor -o /etc/apt/keyrings/docker.gpg
sudo chmod a+r /etc/apt/keyrings/docker.gpg

echo \
  "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] https://download.docker.com/linux/ubuntu \
  $(. /etc/os-release && echo "$VERSION_CODENAME") stable" | \
  sudo tee /etc/apt/sources.list.d/docker.list > /dev/null

sudo apt-get update
sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo usermod -aG docker $USER
```

بررسی نصب (پس از خروج و ورود مجدد به SSH):

```bash
docker --version
docker compose version
```

---

## 3. Configure Domain in `Caddyfile` / تنظیم دامنه

پروژه را روی سرور کلون یا کپی کنید (مثلاً در `/opt/studiolite`) و فایل `Caddyfile` را ویرایش کنید:

```bash
cd /opt/studiolite
nano Caddyfile
```

عبارت `studio.yourdomain.com` را با دامنه واقعی خود جایگزین کنید. تنظیم `flush_interval -1` را حذف نکنید (برای همگام‌سازی زنده SSE بین اعضای تیم لازم است).

---

## 4. Start StudioLite / اجرا و ساخت کانتینر

پوشه‌های داده را بسازید و سرویس‌ها را بالا بیاورید:

```bash
mkdir -p data/workspaces data/config
docker compose up -d --build
```

بررسی وضعیت و لاگ‌ها:

```bash
docker compose ps
docker compose logs -f studiolite caddy
```

پس از چند ثانیه، Caddy به‌صورت خودکار گواهی SSL (Let's Encrypt) می‌گیرد و اپ روی `https://studio.yourdomain.com` در دسترس است.

---

## 5. Create First Admin Account / ساخت اولین اکانت ادمین

1. آدرس `https://studio.yourdomain.com` را در مرورگر باز کنید.
2. صفحه **Register / Sign In** نمایش داده می‌شود (در حالت `VPS_MODE=true` ورود اجباری است).
3. روی **Register** بزنید و نام کاربری، نام نمایشی و رمز عبور قوی وارد کنید.
4. **اولین کاربری که ثبت‌نام کند به‌صورت خودکار نقش `admin` می‌گیرد.**
5. از بخش **Settings -> AI & APIs** کلیدهای AI (مانند Gemini، OpenAI، Claude، OpenRouter یا Custom API) را ثبت و با دکمه **Test** بررسی کنید.

---

## 6. Add Teammates & Team Projects / افزودن هم‌تیمی‌ها

1. لینک `https://studio.yourdomain.com` را به اعضای تیم بدهید تا از بخش **Register** اکانت خود را بسازند.
2. هنگام ساخت پروژه جدید در داشبورد، حالت پروژه را روی **Team** (قابل مشاهده برای تیم) یا **Personal** (شخصی) بگذارید.
3. برای اشتراک‌گذاری یک پروژه شخصی با افراد خاص، روی دکمه **Team Members / Share** روی کارت پروژه کلیک کنید، نام کاربری هم‌تیمی را وارد کنید و نقش (`editor` یا `viewer`) بدهید.
4. تغییرات هم‌تیمی‌ها (تسک‌ها، GDD با Yjs CRDT، Board Notes، ایده‌ها، جدول بالانس و Devlog) از طریق WebSocket و SSE به‌صورت زنده همگام‌سازی می‌شوند.

### اتصال از اپلیکیشن دسکتاپ ویندوز (`GDDRoom.exe`) به VPS
1. هم‌تیمی‌هایی که نسخه دسکتاپ (`GDDRoom.exe`) را دانلود کرده‌اند، روی دکمه **Connect VPS** در نوار بالا (یا منوی راست‌کلیک آیکون System Tray → **Switch Server (Local / Remote VPS)...**) کلیک کنند.
2. گزینه **Remote Team VPS** را انتخاب کرده، آدرس سرور (مثلاً `https://studio.yourdomain.com`) را وارد کنند، **Test Connection** بزنند و روی **Save & Connect** کلیک کنند.
3. از آن به بعد اپ دسکتاپ مستقیم به VPS تیم وصل می‌شود (همچنین می‌توان با سوییچ `--server=https://studio.yourdomain.com` یا `--local` اجرا کرد).

---

## 7. Daily Backup Cron / بکاپ روزانه خودکار

یک پوشه برای بکاپ‌ها بسازید:

```bash
sudo mkdir -p /var/backups/studiolite
sudo chown $USER:$USER /var/backups/studiolite
```

کران‌جاب روزانه (ساعت 03:00 بامداد، نگهداری بکاپ‌های ۱۴ روز اخیر) را اضافه کنید:

```bash
crontab -e
```

این خط را در انتهای فایل اضافه کنید:

```cron
0 3 * * * tar -czf /var/backups/studiolite/studiolite-$(date +\%F).tar.gz -C /opt/studiolite data && find /var/backups/studiolite -name "studiolite-*.tar.gz" -mtime +14 -delete
```

تست دستی بکاپ:

```bash
tar -czf /var/backups/studiolite/studiolite-test.tar.gz -C /opt/studiolite data && ls -lh /var/backups/studiolite
```

---

## 8. Useful Maintenance Commands / دستورات نگهداری

```bash
# بروزرسانی کد و بیلد مجدد
git pull && docker compose up -d --build

# ری‌استارت سرویس
docker compose restart studiolite

# توقف کامل
docker compose down
```
