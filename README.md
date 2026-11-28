# The Table That Never Ends

*A weird-uncle agent that lives on a Fly.io Sprite. Built for Fly.io Hacksgiving 2026 (going for the Weird Uncle Award).*

You land at a holiday arrivals hall. An immigration officer asks you a few odd questions (what's in your carry-on, who you are to this family, what they heard about you this year, your comfort food, how you handle drama), and the **continent comes last**. Then the stamp slams down and sends you to a family holiday dinner in one country: a Lagos Christmas, a Peruvian Nochebuena, an Ethiopian Genna. Everyone at the table is from that culture.

The family talks to you in real time. The **Weird Uncle** hosts every table on Earth. He's also the hidden director who decides who speaks next. There are four moments (seating, the toast, the secret, dessert), and each ends with 2–3 choices plus *say something else*. The deck can throw in twists like a power cut, a surprise guest, or a phone ringing at the worst time. The uncle closes his ledger with your fate: **good** (claimed by the family), **bad** (on dish duty forever) or **strange** (you might be the next weird uncle). You get a passport-page ending card sized for X.

**The part that never ends:** each country keeps its ledger on the Sprite's disk. The next guest hears gossip about you. While nobody is visiting, the family keeps living: the Sprite writes small things that happened since you left, like a seat given away or a rumour that grew. The uncle also brings news from other countries' tables.

## How it works

```
server.js          single dependency-free Node server (static frontend + JSON API)
llm.js             pluggable OpenAI-compatible provider (Sprites connector first)
public/            phone-first UI: passport/stamp airport, candlelit table, canvas ending card
content/           culture sheets: airport.json, events.json, template.json, index.json, <country>.json
data/ledger/       per-country ledgers (guests + "while you were away" happenings)   <- persist this
data/tables/       AI-generated sheets for countries without a hand-written one       <- persist this
scripts/           sync-content.sh, sprite-setup.sh, shots.js (headless playthrough + screenshots)
```

* **Address step:** read from `airport.json` (`sets: "address"`): son/nephew, daughter/niece, "let them guess" or your own words. Relatives' kin words follow it. "Let them guess" means they use neutral words and sometimes argue about it. The passport photo is one plain silhouette unless the sheet sets `passportPhoto.genderedArt: true` or `type: "photo"`, which switches to man/woman/mystery silhouettes. If the sheet has no such step, a fallback photo step is added first.
* **Returning visitors:** the browser keeps a guest ID, and the server keeps `data/guests/<id>.json` (interview answers plus every visit). "Return to your family" re-enters the same table with the same passport. The family recognises you and brings up what you did last time, and anything that happened since you left is shown. This survives server restarts, since it's all on disk.
* **Family timeline:** every guest and offstage happening for a table, shown on the ending screen (`GET /api/timeline?slug=`).
* **Airport scoring** follows `airport.json`. Questions 5–6 and any typed answers add country weights. If you pick a continent, the best-scoring country in it wins. "Let the stamp decide" picks the best continent first. Ties break at random. `index.json` is re-read on every stamp, so new countries and tiers (demo/polished/light) show up without a restart.
* **Countries without a sheet** get one generated from `template.json` the first time someone lands there. It's saved to `data/tables/` so that family stays the same forever.
* **Director loop:** each turn makes one LLM call with the culture card, your passport, the ledger, the current moment and any twist. It returns 1–3 short lines from the people best placed to answer, plus a mood score. The mood adds up and pushes the final fate.
* **Idle banter:** if you go quiet for about 24 seconds, two relatives talk to each other, at most twice per moment.
* **Content filter:** each sheet's `llmNotes.contentFilter` plus fixed rules (PG-13, never break character, shut down hateful or sexual input in character).

## Run locally

```bash
node server.js                    # http://localhost:8080
# LLM config: copy .env.example and export what you need. With no key it runs in mock mode (canned lines).
GROQ_API_KEY=... node server.js   # fast dev fallback
```

Handy: `/?country=nigeria` forces the demo table, `?fast` skips the typewriter effects, `GET /api/health` shows LLM latency, and `POST /api/offstage` runs a "family keeps living" tick now.

## Deploy on a Fly.io Sprite (Hacksgiving path)

1. **Fly.io account** (free plan): sign up at fly.io/hacksgiving.
2. **Connector** (this is the required "Sprites connector"). In the Fly dashboard, open your org, then **Sprites → Connectors → Add connector**:
   * **Ollama** (featured partner): paste an Ollama Cloud API key from ollama.com/settings/keys. You bring your own key and Ollama bills your account.
   * or **OpenRouter**: use your own key, or the managed connector with prepaid credits.
   * Open the connector's **Access configuration** and allow your Sprite (name prefix `table`, or allow all). Note the `conn_…` ID.
3. **Sprite**:
   ```bash
   curl -fsSL https://sprites.dev/install.sh | sh
   sprite login
   sprite create table-that-never-ends && sprite use table-that-never-ends
   sprite console                         # inside the Sprite:
     git clone <this repo> app && cd app
     LLM_PROVIDER=sprites-ollama SPRITES_CONNECTION_ID=conn_xxx LLM_MODEL=gpt-oss:20b ./scripts/sprite-setup.sh
     curl -s localhost:8080/api/health    # check provider + latency
   exit
   sprite config update --url-auth public # make the Sprite URL public for judges
   sprite info                            # prints the public URL
   ```
   `sprite-setup.sh` registers a Sprite **service** (`sprite-env services create … --http-port 8080`). The service starts at boot, restarts on crash and wakes on HTTP requests. Ledgers live in `app/data/` on the Sprite's persistent disk.
   If you skip `SPRITES_CONNECTION_ID`, the app tries to discover the connector from `https://api.sprites.dev/v1/gateway/list`. You can also set `SPRITES_GATEWAY_URL` to the exact OpenAI-compatible base URL shown on the connector page.

The `Dockerfile` is optional, for running the same app on a Fly Machine or anywhere else (mount `/data`).

## Credits

Culture sheets, airport interview and event deck by pinecone. Rules check and demo copy by air. Build by Gojo. Concept by Elijah.
