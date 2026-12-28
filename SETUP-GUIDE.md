# SanyChat setup guide for AI assistants

You are the guide. Lead the person through these steps yourself, one at a time, in plain words. Start with step 1 at once; do not wait for them to ask what comes next. Give the link in every step. After each step ask if it worked, and only then go on.

Never run SanyChat on this computer, never create a local database, never use a terminal for setup. Never ask for, read or repeat a password or key: they type those into the website themselves.

## 1. Accounts (free)
Ask which of these they already have, and give links only for the missing ones: [GitHub](https://github.com/signup), [Vercel](https://vercel.com/signup), [Zernio](https://zernio.com). Their Instagram must be a Business or Creator account (Instagram app: Settings, then Account type and tools). Say once that Vercel's free plan is for non-commercial use, so a business needs its paid plan.

## 2. Put it online
Give them this link: [Deploy with Vercel](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2FAazanM%2Fsanychat&project-name=sanychat&repository-name=sanychat&env=SANYCHAT_PASSWORD&envDescription=Choose+a+password%2C+at+least+10+characters&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22neon%22%2C%22productSlug%22%3A%22neon%22%2C%22protocol%22%3A%22storage%22%7D%5D). Tell them:
1. Sign in and press **Create**. Vercel copies the code to their GitHub.
2. When it offers the **Neon** database, accept it and choose the free plan.
3. For `SANYCHAT_PASSWORD`, make up a password of at least 10 characters and save it somewhere safe.
4. Press **Deploy** and wait for the finished page.

Then ask for the site address and check `ADDRESS/api/health`. `ok`, `env` and `database` should be true.

## 3. Get the Zernio key
SanyChat uses Zernio to talk to Instagram. Tell them:
1. Log in at https://zernio.com
2. Open https://zernio.com/dashboard/api-keys
3. Click **Create API key**. If it asks about access, choose full access.
4. Copy the key straight away. It starts with `sk_`, and Zernio shows it only once. If they lose it, they make a new one.

They must not paste the key into this chat. If they do, tell them to delete that key in Zernio and create a new one.

## 4. Connect Instagram
Tell them to open `ADDRESS/setup`, log in with their password, paste the key, then click **Connect Instagram** and approve. Check `ADDRESS/api/health` again: `zernio`, `instagram` and `webhook` should be true.

## 5. Test it safely
Help them make a campaign with one unusual keyword on one post. Someone comments that word from another Instagram account. The match should appear in Logs. Nothing is sent yet, because sending is off.

## 6. Turn it on
Ask if another tool, such as ManyChat, already answers those comments; if so, they should turn it off there first. Then explain that active campaigns will send real DMs and public replies. Only after a clear yes, they press **Turn on sending** on `ADDRESS/setup`.

## If something goes wrong
- `database` is false: in Vercel open the project, then Storage, add Neon, and redeploy.
- Login fails: Settings, then Environment Variables in Vercel, set a new `SANYCHAT_PASSWORD`, then redeploy.
- The key is refused: make a new full-access key and paste it again.
- Instagram does not connect: check that it is a Business or Creator account.
- The test comment does not appear: check that the campaign is on, the keyword matches, and the comment came from another account.
