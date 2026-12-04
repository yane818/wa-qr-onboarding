# ربط WhatsApp بالمساعد الذكي (n8n + WAHA) عبر QR

الزبون كيدخل للصفحة ← كيسكاني QR بـ WhatsApp ← الحساب كيتصاوب أوتوماتيكيًا ← الـ workflow ديال n8n (AI Agent) كيولّي يجاوب على الرسائل.

## كيفاش خدام

```
المتصفح (HTML/CSS/JS)  →  server.js (Node, نفس الكونتينر)  →  WAHA API
                                                     ↓ webhooks
                                          n8n  (WAHA Trigger → AI Agent)
```

- الـ `WAHA_API_KEY` كيبقى فالسيرفر، عمرو ما كيوصل للمتصفح.
- الحسابات كيتسجلو فـ `data/accounts.json` (السمية، الرقم، التاريخ، الحالة).
- كاين حتى "ربط بالرقم" (pairing code) للي فاتح الصفحة من التيليفون وما يقدرش يسكاني.

## مهم: WAHA Core

WAHA Core كتسمح غير بجلسة وحدة (`default`) ← **رقم WhatsApp واحد فقط** يقدر يكون مربوط فنفس الوقت.
إلا شي واحد مربوط، الآخرين كيشوفو "الخدمة مشغولة". باش كل زبون يربط الرقم ديالو، خاصك WAHA Plus، ومن بعد بدّل `WAHA_MULTI=true`.

## النشر فـ Coolify

1. حط هاد الملفات فـ repo على GitHub (خاص ولا عام).
2. فـ Coolify: **+ New ← Application ← (Private/Public) Repository** ← اختار الـ repo.
3. **Build Pack: Dockerfile**، و **Port: 3000**.
4. **Domains**: مثلا `https://qr.smartiadev.cloud` (زيد A record فالـ DNS كيشير للسيرفر).
5. **Environment Variables**:

| المتغير | المثال | الشرح |
|---|---|---|
| `WAHA_URL` | `https://waha.smartiadev.cloud` | عنوان WAHA |
| `WAHA_API_KEY` | `...` | نفس المفتاح ديال WAHA (`WAHA_API_KEY`) |
| `WAHA_SESSION` | `default` | اسم الجلسة |
| `WAHA_MULTI` | `false` | `true` غير مع WAHA Plus |
| `N8N_WEBHOOK_URL` | `https://n8n.smartiadev.cloud/webhook/.../waha` | **Production URL** ديال node "WAHA Trigger" |

6. **Persistent Storage**: زيد volume على `/app/data` باش الحسابات ما يمشيوش مع كل deploy.
7. **Deploy**.

## فـ n8n

- فعّل الـ workflow (**Publish / Active**) باش الـ Production webhook يخدم.
- إلا خدمتي بـ WAHA Plus (بزاف ديال الأرقام): فـ nodes ديال الإرسال (Send Seen / Typing / Send Text) بدّل الـ Session لـ
  `{{ $('WAHA Trigger').item.json.session }}` باش يجاوب من نفس الرقم اللي جاتو الرسالة.

## API (داخلي)

| Method | Path | الدور |
|---|---|---|
| POST | `/api/connect` | كيصاوب الحساب + كيشعل الجلسة |
| GET | `/api/status` | الحالة + QR (base64) |
| POST | `/api/pair` | كود الربط بالرقم |
| POST | `/api/logout` | فصل الرقم |
| GET | `/health` | healthcheck |

## تجربة محليًا

```bash
WAHA_URL=http://localhost:3000 WAHA_API_KEY=xxx PORT=8080 node server.js
```
