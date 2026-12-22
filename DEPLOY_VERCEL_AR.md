# نشر تلاوة على Vercel (مع إشعارات الأذان)

## 1) مفاتيح الإشعارات (مرة واحدة)
على جهازك في مجلد المشروع:

    npm install
    npx web-push generate-vapid-keys

- **Public Key**: حطه في `config.js` مكان `PASTE_VAPID_PUBLIC_KEY_HERE`.
- **Private Key**: ماتحطوش في أي ملف. هتحطه في Vercel في الخطوة 3.

ومفتاح سري للـcron تولّده بأي طريقة، مثلاً `openssl rand -hex 32`.

## 2) رفع المشروع على Vercel
**الطريقة الأسهل (من المتصفح):**
1. ارفع مجلد المشروع على GitHub (repository جديد).
2. في Vercel اضغط **Add New… ← Project** واختار الـrepository.
3. Framework Preset: **Other**. اضغط **Deploy**.

**أو من التيرمينال:**

    npm i -g vercel
    cd tilawa-web
    npm install
    vercel login
    vercel --prod

## 3) قاعدة البيانات (Upstash Redis)
في صفحة المشروع على Vercel: **Storage ← Connect Store ← Upstash (Redis)** وأنشئ قاعدة جديدة واربطها بالمشروع. ده بيضيف متغيرات `UPSTASH_REDIS_REST_URL` و`UPSTASH_REDIS_REST_TOKEN` تلقائياً.

## 4) متغيرات البيئة
**Settings ← Environment Variables** وأضف:
- `VAPID_PUBLIC_KEY` = المفتاح العام (نفس اللي في `config.js`)
- `VAPID_PRIVATE_KEY` = المفتاح الخاص
- `VAPID_SUBJECT` = `mailto:بريدك@example.com`
- `CRON_SECRET` = المفتاح السري اللي ولدته

بعدها اعمل **Redeploy** من تبويب Deployments عشان المتغيرات تدخل.

## 5) تشغيل الإشعارات كل دقيقة
Vercel على خطة Hobby المجانية بيشغّل الـCron **مرة في اليوم بس**، فلازم خدمة cron خارجية مجانية:

1. افتح https://cron-job.org (أو أي خدمة مشابهة) واعمل حساب.
2. أنشئ Job جديد:
   - URL: `https://اسم-المشروع.vercel.app/api/send-adhan`
   - Schedule: كل دقيقة (`* * * * *`)
   - Header: `Authorization` بقيمة `Bearer <CRON_SECRET>` (بنفس المفتاح السري)

> لو عندك خطة **Pro**: ممكن تضيف في `vercel.json`:
> `"crons": [{ "path": "/api/send-adhan", "schedule": "* * * * *" }]`
> وVercel بيبعت الـsecret لوحده. ماتضيفهاش على Hobby لأن الـdeploy هيفشل.

## 6) التجربة
- افتح الموقع من الهاتف ووافق على الإشعارات (Android بـChrome، iPhone بعد الإضافة للشاشة الرئيسية).
- اختبر الـendpoint يدوياً من التيرمينال:

      curl -H "Authorization: Bearer <CRON_SECRET>" https://اسم-المشروع.vercel.app/api/send-adhan

  المفروض يرجّع JSON زي `{"checked":1,"sent":0,"removed":0,"failed":0}`.
- في Vercel ← **Logs** هتشوف سجل كل تشغيل. وقت الصلاة هتشوف `"sent":1`.

## ملاحظات
- الإشعار بيوصل والموقع مقفول، بس **الصوت صوت الإشعار الافتراضي** للجهاز (ده قيد في الويب).
- لو شفت خطأ `push run failed` في الـLogs غالباً المفتاح الخاص أو `VAPID_PUBLIC_KEY` مش متطابقين، أو الـRedis مش متوصل.
- لو غيّرت المفاتيح، لازم تحدّث `config.js` ومتغيرات Vercel وتمسح الاشتراكات القديمة (الهواتف هتشترك تاني تلقائياً عند فتح الموقع).
- الاشتراكات مفتوحة لأي حد، ولو الموقع اتنشر على نطاق واسع لازم نضيف حماية.
