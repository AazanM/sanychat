# SanyChat

SanyChat sends Instagram DMs when comments match your campaign.

## Set it up with your AI

Paste this into Claude Code, Codex, Cursor or any AI chat that can open links:

```
Set up SanyChat with me. Read https://shop.sanedevs.com/sanychat.txt and guide me one step at a time.
```

It gives you every link and step, including the Zernio key.

## Or do it yourself

You need free accounts on [GitHub](https://github.com/signup), [Vercel](https://vercel.com/signup) and [Zernio](https://zernio.com), plus an Instagram Business or Creator account.

<!-- SANYCHAT_DEPLOY_LINK_START -->
[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2FAazanM%2Fsanychat&project-name=sanychat&repository-name=sanychat&env=SANYCHAT_PASSWORD&envDescription=Choose+a+password%2C+at+least+10+characters&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22neon%22%2C%22productSlug%22%3A%22neon%22%2C%22protocol%22%3A%22storage%22%7D%5D)
<!-- SANYCHAT_DEPLOY_LINK_END -->

1. Click **Deploy with Vercel**. Sign in. Vercel copies the code to your GitHub and creates a Neon Postgres database. Choose one `SANYCHAT_PASSWORD` with at least 10 characters.
2. Open the finished site and log in with that password.
3. Get your Zernio key: open https://zernio.com/dashboard/api-keys, click **Create API key** and copy it at once. Zernio shows it only once. Then paste it on your site's `/setup` page and click **Connect Instagram**.
4. Create a campaign. Post one test comment from another account and check that it matches.
5. When you are ready, turn on sending with the switch on the same page.

No terminal, `APP_ORIGIN` or other secrets are needed.

## Cost

Vercel Hobby is free for personal, non-commercial use. Commercial use needs a Vercel plan that allows it. Neon Free has usage limits; extra use may cost money. Zernio currently includes two connected accounts and 10,000 outbound messages per month in its free allowance. Check each provider’s current terms and billing screen. Instagram account and messaging rules are set by Meta. Prices: [Vercel](https://vercel.com/pricing), [Neon](https://neon.com/pricing), [Zernio](https://docs.zernio.com/pricing).

## Stuck?

- **Vercel asks about payment or plan:** stop and read the plan screen. Hobby is non-commercial; do not choose a paid plan unless you want it.
- **Login does not work:** use the exact password chosen during deployment. If you lost it, open the project in Vercel, go to Settings, then Environment Variables, set a new `SANYCHAT_PASSWORD`, and redeploy from the Deployments page.
- **Instagram does not connect or the test does not match:** check that the key is full-access and the account is Business or Creator, then follow the message on `/setup`.
