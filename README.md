# Xabar tarqatuvchi bot

Siz botga xabar forward qilasiz. Bot uni tanlangan guruh va kanallarga yuboradi.

## Ishga tushirish

1. Bu papkani GitHub’ga yuklang va Vercel’da loyiha sifatida oching.
2. Vercel loyihasida Storage bo‘limidan Upstash Redis va Upstash QStash’ni ulang. Kalitlar o‘zi qo‘shiladi.
3. Settings, Environment Variables bo‘limiga ikkita qiymat yozing:
   - `BOT_TOKEN`: BotFather bergan token
   - `ADMIN_PAROL`: o‘zingiz o‘ylagan parol, kamida 8 belgi
4. Redeploy qiling.
5. Sayt manzilini oching. Hamma qatorda “Tayyor” yozuvi chiqishi kerak.
6. Botni oching va parolni yozing. Birinchi to‘g‘ri yozgan odam bot egasi bo‘ladi, keyin parol ishlamaydi.

## Guruh va kanal qo‘shish

- Yangi joy: botni kanalga xabar joylash huquqi bilan admin qiling yoki guruhga qo‘shing. U ro‘yxatga o‘zi tushadi.
- Bot oldindan turgan joy: panelda “Guruh va kanallar”, keyin “Eskisini ulash”. Guruh ichida `/ulash@bot_nomi` deb yozsangiz ham bo‘ladi.
- Botni begona odam qo‘shsa, bot avval egasidan so‘raydi.

## Bilib qo‘ying

- Yuborilgan xabarni 48 soat ichida o‘chirish mumkin. Bu Telegram cheklovi.
- Rejaga qo‘yilgan xabarning aslini bot chatidan o‘chirmang.
- Vaqt Toshkent bo‘yicha.

## Sinov

`npm install`, keyin `npm test`
