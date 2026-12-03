# اتصال امن کانال YouTube گوشی‌باز

## مقصد مصوب

- کانال مقصد: @gushibaaz
- الگوی محتوا: همان فایل منتشرشده در فیلو، بدون تدوین یا تغییر تصویر/صدا.
- وضعیت فعلی: فقط بررسی اتصال حساب پیاده‌سازی شده است؛ این مخزن هنوز ناشر YouTube ندارد.
- کنترل انتشار: workflow اتصال صرفاً کانال را می‌خواند و هیچ ویدئویی آپلود نمی‌کند.

## یک‌بار اتصال OAuth

1. در Google Cloud Console یک پروژه بساز و YouTube Data API v3 را فعال کن:
   https://console.cloud.google.com/
2. در Google Auth Platform، صفحهٔ رضایت OAuth را برای نوع کاربر External تنظیم کن.
3. یک OAuth Client از نوع Web application بساز و این نشانی را دقیقاً به Authorized redirect URIs اضافه کن:
   https://developers.google.com/oauthplayground
4. در OAuth 2.0 Playground تنظیمات (چرخ‌دنده) را باز کن، گزینهٔ Use your own OAuth credentials را فعال کن و Client ID و Client Secret خودت را وارد کن:
   https://developers.google.com/oauthplayground
5. این دو scope را درخواست کن:
   - https://www.googleapis.com/auth/youtube.upload
   - https://www.googleapis.com/auth/youtube.readonly
6. با همان حساب Google که مالک یا مدیر کانال @gushibaaz است اجازه بده. در مرحلهٔ دوم Playground کد را به توکن تبدیل کن و Refresh Token را بردار.
7. در GitHub مخزن Mehran0960/Goushibaaz، به Settings → Secrets and variables → Actions برو و یک Repository Secret با نام YOUTUBE_OAUTH_JSON بساز. مقدار آن باید JSON زیر باشد و مقادیر واقعی را خودت داخل GitHub وارد کنی:

    {
      "client_id": "YOUR_CLIENT_ID",
      "client_secret": "YOUR_CLIENT_SECRET",
      "refresh_token": "YOUR_REFRESH_TOKEN"
    }

Client Secret و Refresh Token را در چت، issue، commit یا log قرار نده. فقط در GitHub Secret ذخیره کن.

## نکتهٔ ماندگاری توکن

برای OAuth خارجی، حالت Testing باعث می‌شود مجوز و Refresh Token برای scopeهای YouTube بعد از ۷ روز منقضی شوند. برای اتصال پایدار، وضعیت برنامه باید با الزامات Google در حالت Production تنظیم شود. برنامهٔ Production که هنوز Verify نشده ممکن است هشدار «Google hasn't verified this app» نشان دهد و محدودیت‌های خودش را داشته باشد؛ پیام‌های Google را نادیده نگیر و در صورت مسدودشدن دسترسی، فرایند رسمی بررسی را طی کن.

## بررسی اتصال؛ بدون انتشار

پس از ذخیرهٔ secret:

1. در GitHub → Actions، workflow با نام Verify Gushibaaz YouTube Connection (No Upload) را باز کن.
2. روی Run workflow بزن.
3. اجرای موفق باید YOUTUBE_CHANNEL_PREFLIGHT_PASSED، نام کانال و Channel ID را نمایش دهد.
4. این workflow فقط تطبیق می‌دهد که حساب مجازشده واقعاً کانال @gushibaaz را مدیریت می‌کند. هیچ درخواست upload یا تغییر عمومی روی کانال انجام نمی‌دهد.

## گیت‌های پیش از فعال‌سازی انتشار

- مجوز بازنشر باید انتشار در YouTube را نیز پوشش دهد؛ مجوز native فیلو به‌تنهایی مجوز مقصد YouTube محسوب نمی‌شود.
- وضعیت‌های pending، unconfirmed یا هر رکوردی که بازبینی حقوقی/درآمدزایی دارد، قابل انتشار خودکار نیست.
- قبل از فعال‌سازی، مسیر دریافت همان فایل رسانه‌ای از انتشار فیلو باید جداگانه تست شود و هش آن با فایل مقصد تطبیق داده شود.
- انتشار عمومی خودکار تا وقتی تأیید نهایی مالک پروژه ثبت نشده باشد غیرفعال می‌ماند.
- هیچ رمزی از حساب Google یا Filo در مخزن ذخیره نمی‌شود؛ فقط OAuth credential مخصوص API در GitHub Secret قرار می‌گیرد.

## مستندات رسمی

- YouTube videos.insert: https://developers.google.com/youtube/v3/docs/videos/insert
- YouTube upload guide: https://developers.google.com/youtube/v3/guides/uploading_a_video
- YouTube OAuth scopes: https://developers.google.com/identity/protocols/oauth2/scopes
- Google OAuth app publishing status: https://developers.google.com/identity/protocols/oauth2/production-readiness/overview
