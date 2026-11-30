# تشغيل خالديو عند المدير والعمل عليه

المستودع: `https://github.com/aiteamKBC/khalidouapp`، والفرع الأساسي `main`.
ابدأ ببرومبت [manager-codex-prompt.md](manager-codex-prompt.md) في Codex على جهاز المدير.
التشغيل الموضح هنا محلي ببيانات تجريبية دائمة؛ لا يحتاج وصولًا لسيرفر الشركة.

## قبل التشغيل

- Git وصلاحية قراءة المستودع؛ لو المستودع خاص سجّل الدخول بحساب المدير، ولا ترسل توكن داخل الشات.
- Python **3.12** وNode.js **24** مع npm، وهما إصدارا بيئة CI المعتمدة لهذا المشروع.
- Windows: السكربت ينزّل PostgreSQL **16.16** المحمول ويتحقق من SHA256، دون تثبيت خدمة نظام أو تغيير PATH.
- Linux/macOS: Docker محلي يعمل وDocker Compose؛ لا تستخدم Docker context لسيرفر بعيد.
- اتصال إنترنت لتنزيل الاعتماديات. لا يلزم تغيير إعدادات الماوس أو النوم أو الشهادات أو الساعة.

## أول مرة على Windows / PowerShell

```powershell
git clone https://github.com/aiteamKBC/khalidouapp.git
cd khalidouapp
git switch -c work/manager-local
py -3.12 scripts/check_protected_rules.py
py -3.12 scripts/local_dev.py setup
```

لو النسخة موجودة بالفعل، احفظ العمل الحالي أولًا ثم استخدم `git fetch origin` و
`git pull --ff-only` على `main` النظيفة. لا تستخدم reset/clean أو force push.
لو اسم الفرع موجود، اختر اسمًا جديدًا بدل استبداله.

افتح جلستين Terminal من جذر المستودع واتركهما تعملان:

```powershell
# الجلسة الأولى: Backend مع إعادة تحميل الكود
py -3.12 scripts/local_dev.py api
```

```powershell
# الجلسة الثانية: Web frontend
py -3.12 scripts/local_dev.py web
```

على Linux/macOS نفس الأوامر باستبدال `py -3.12` بـ`python3.12`.
قاعدة البيانات تبدأ أثناء setup، ويتأكد أمر api من تشغيلها عند العودة لاحقًا.

## الروابط وبيانات الدخول

| الخدمة | الرابط |
|---|---|
| الويب | http://127.0.0.1:5180 |
| API | http://127.0.0.1:8020/api/v1 |
| صحة قاعدة البيانات والمخطط | http://127.0.0.1:8020/api/v1/health/db |
| توثيق API | http://127.0.0.1:8020/docs |
| PostgreSQL المحلي | 127.0.0.1:55434، قاعدة khaliduo_local |

بيانات الدخول المحلية المولّدة محفوظة في `.local-dev/credentials.txt`:
مدير `manager@khaliduo.example.com` وموظف `employee@khaliduo.example.com`، بكلمتي مرور عشوائيتين.
يجب أن يؤكد Codex نجاح `/health/db` وظهور الواجهة ونجاح تسجيل الدخول المحلي قبل إعلان اكتمال التشغيل.

البيانات والمفاتيح تحفظ في `.local-dev/` على Windows وفي volume المشروع
`khaliduo-local` لقاعدة Docker على Linux/macOS. إعادة setup تعيد استخدام المفاتيح
والبيانات ولا تمسح الشركات أو تعيد تعيين كلمات المرور. سجلات PostgreSQL في `.local-dev/`.
ملفات هذا المجلد خاصة بالجهاز، فلا ترفعها أو تشاركها بين نسختين أو تغيّر محركها في مكانه.
أوقف api وweb بـCtrl+C في جلستيهما، ثم عند الحاجة:

```powershell
py -3.12 scripts/local_dev.py stop-db
```

أمر الإيقاف لا يحذف قاعدة البيانات. لو منفذ مستخدم، حدّد العملية بدل إيقاف أي برنامج عشوائيًا.

## ملف البيئة الذي سيُرسل بشكل خاص

لا ترفع `.env` أو `.envrc` أو `.direnv/` إلى Git ولا تعرض محتوياتها في الشات أو التقرير.
التشغيل المحلي يولّد إعداداته ومفاتيحه ويستخدم قاعدة محلية مستقلة. لا يقرأ `backend/.env`؛
ويستبعد إعدادات قاعدة البيانات والبريد والإنتاج الموروثة من الطرفية.
لا تنفّذ `direnv allow` أو سكربت `.envrc` لمجرد وجوده. أي تكامل تطوير خاص يحتاج
مراجعة منفصلة لقيم التطوير، دون توصيل migrations أو seed ببيانات الموظفين الحقيقية.
لا تبدّل مفاتيح التشفير لنسخة تحتوي بيانات فعلية؛ المفتاح الجديد لا يفك تشفير البيانات القديمة.

## العمل اليومي

1. اقرأ `AGENTS.md` و[القواعد المحمية](protected-rules.md) قبل التعديل.
2. اعمل على فرع مستقل. افحص المسارات المقترحة قبل الكتابة:

   ```powershell
   py -3.12 scripts/check_protected_rules.py --paths frontend/admin-dashboard/src/features/projects/components/project-dialog.tsx
   ```

3. لو الطلب يمس قاعدة محمية، يعرض Codex القاعدة والنتيجة المتوقعة والبديل الآمن ويوقف هذا الجزء.
   مرور الاختبارات أو طلب عام «ظبط الكود» لا يصرّح بتغيير سياسة الحضور أو الحساسية أو النوم.
4. حافظ على Clean Architecture داخل modular monolith كما هو موثّق في
   [application-architecture.md](application-architecture.md). لا تعِد كتابة النظام بالكامل.
5. اختبر التغيير وارفع فرعًا وPR للمراجعة. الدفع إلى main لا يشغّل نشر الإنتاج في
   workflow الموجود حاليًا؛ النشر فيه `workflow_dispatch` صريح، وLovable يستقبل تغييرات الفرع المتصل.

## فحوص التطوير والإصدارات

```powershell
py -3.12 scripts/check_protected_rules.py
backend/.venv/Scripts/python.exe scripts/check_architecture.py
node frontend/admin-dashboard/node_modules/typescript/bin/tsc --project frontend/admin-dashboard/tsconfig.json --noEmit
```

للعمل على التطبيق المكتبي أو تشغيل بوابة الاختبارات الكاملة، ثبّت اعتمادياته وأدوات الاختبار:

```powershell
npm ci --prefix frontend/desktop-agent
npm ci --prefix e2e
./scripts/test-khaliduo.ps1 -Suite all -Profile quick -InstallTools
# التحقق الموسع قبل نشر تغيير وقت/تتبع مصرح به:
./scripts/test-khaliduo.ps1 -Suite all -Profile nightly
```

استخدم مسار `backend/.venv/bin/python` على Linux/macOS. اختبارات Electron والتوقيت
الأصلية تستهدف Windows؛ اختبار تغيير وقت/نوم النظام له VM منفصلة كما في `e2e/README.md`.
بيئة E2E وقاعدتها مؤقتتان وقد تُعاد تهيئتهما؛ لا تستخدمها لحفظ عمل المدير اليومي.
التطبيق المكتبي المثبّت للموظف وبياناته الحقيقية لا يدخلان في الاختبار المحلي.

## حدود الحماية والنشر

`AGENTS.md` يوجّه Codex، والفحص الآلي يرفض تغيير الملفات المحمية مقارنة بالبصمات
المراجعة. لا توجد كلمة سر أو زر bypass في السكربت. تغيير ملف البصمات مع الكود يمكن
أن يتجاوز فحصًا يعتمد على نفس المستودع؛ لذلك لا تمنح كل مطوّر صلاحية نشر أو تعديل الحماية.

المنع على مستوى GitHub يحتاج من مالك المستودع تفعيل حماية `main`، واشتراط PR
والفحوص ومراجعة مالك القواعد، وحصر صلاحيات وأسرار نشر الإنتاج. لا ينشئ هذا الدليل
تلك الصلاحيات تلقائيًا. جلسة Codex جديدة من جذر المستودع تقرأ التعليمات؛ تجنّب
ملف `AGENTS.override.md` أو تعليمات فرعية تلغيها. مرجع السلوك:
[إرشادات Codex الرسمية](https://developers.openai.com/codex/guides/agents-md).

لا يتضمن برومبت التشغيل SSH أو نشرًا أو رفع مثبّت. أي نشر لاحق يحتاج طلبًا صريحًا،
وبوابة الاختبار المطابقة لنفس الكود، والنسخة الموقعة، ونسخة رجوع وفحصًا فعليًا بعد النشر.
