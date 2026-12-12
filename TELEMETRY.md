# What Starquix sends

Starquix is free and open source. To know what to fix, the desktop app counts a few things and sends them to
`numbers.starquix.app`, a small server we run ourselves on Cloudflare. No other company gets them.

## Only if you say yes

On the first run the app asks until you answer: "Help us fix the bugs." Nothing is counted, kept for counting or sent
before you answer. If you say no, or close the question, nothing is ever sent and we never ask again.

If you say yes, the app sends one short message when one of these happens:

| Event | When | How often |
|---|---|---|
| First Run | you say yes | once |
| Still Here | the app opens | once a week |
| First Project | you make or import your first project | once |
| WordPress Import Started / Finished / Failed | a WordPress import starts, ends or fails | every time |
| First Publish | your first publish goes live | once |
| Published | a publish goes live | once a week |
| Publish Failed | a publish fails | every time |
| Used AI | you send the AI a message | once a week |

Each message holds only:

- the event name;
- a random number made for this install, so we can see whether people come back. It is not tied to your name,
  email or computer;
- the week you said yes, like `2026-W50`, and how many weeks ago that was;
- the app version;
- `mac`, `windows`, `linux` or `other`;
- `desktop`.

The server keeps the date, not the time. It does not keep your IP address or browser details. Messages are kept in
our own database at Cloudflare, in the EU, for 12 months, then deleted.

If a new release sends anything not listed here, the app asks you again first and sends nothing new until you answer.

## Never

Your sites, text, images or files. File names and site addresses. AI prompts and keys. Your name or email.

## Switch it off

On the project list, open Settings (the gear) and turn off "Share usage counts". The app stops sending and asks our
server to delete every message with your install number. If you are offline, it asks again each time it starts until
the server confirms. Starting the app with the environment variable `SQ_NUMBERS=off` also turns everything off.

Dev builds and builds you compile yourself send nothing and never ask: only our release builds know the server's
address.

The code is `app/src/services/numbers.ts`. The web demo sends none of this; it counts anonymous page views with
[Plausible](https://plausible.io) instead.
