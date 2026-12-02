# Plan de migration vers l'API officielle Proton Lumo

> Contexte: Proton a annoncé une **API officielle pour Lumo** (payante, en cours de déploiement).
> Tant qu'elle est gratuite via le web, on fork `lumo-tamer` pour figer les capabilities actuelles.
> Le jour du switch, ce plan s'applique pour garder les mêmes capabilities via l'API payante.

## Architecture actuelle (v0.5.0, forké depuis ZeroTricks/lumo-tamer@main)

```
[ OpenAI-compat API server / CLI / HA / WebUI ]
        │  (interfaces stables)
        ▼
  lumo-client  ←—— SEULE couche qui connaît le protocole privé Proton
        │
  ProtonApi (interface dans src/lumo-client/types.ts)
        ├─ src/lumo-client/client.ts (333 l.) — POST /v1/chat, streaming, encryption params
        ├─ src/app/urls.ts — https://lumo.proton.me/api, account.proton.me/api
        └─ src/auth/* — login (Go binary), browser, rclone, vault chiffré
```

Points clés:
- **`ProtonApi` est l'interface de séparation** — consommée par api/server, cli, conversations (19 fichiers importent lumo-client).
- Le protocole privé utilise le chiffrement côté client (`core/encryption`, `encryptionParams`).
- Les tools (native-tool-call-processor, streaming-tool-detector) opèrent sur les flux — à porter vers le format de l'API officielle si elle expose tool-calls natifs (ou à émuler).

## Stratégie de migration (jour J)

1. **Ne pas réécrire lumo-client** — créer `src/official-client/` implémentant la même interface `ProtonApi` via l'API officielle (endpoint + auth par clé API/payante).
2. **Sélecteur de client** dans `src/auth/api-factory.ts` :
   ```yaml
   lumo:
     mode: "official"   # ou "web" (protocole privé actuel)
     apiKey: "...       # (si l'API officielle utilise une clé)
   ```
3. **Adapter le transport**: si l'API officielle est OpenAI-compatible (comme suggéré dans l'annonce), le `message-converter` et les routes existantes restent quasi tels quels — seule l'implémentation `ProtonApi` change.
4. **Conversations sync**: si l'API officielle expose les conversations Proton, garder `conversations/store.ts` → sinon fallback au store local (déjà présent : `conversations/fallback/`).
5. **Auth**: l'API payante aura probablement une clé simple → nouvelle classe dans `src/auth/providers/` (ex: `official.ts`), le vault reste pour le mode web.

## À surveiller / veille upstream

- Upstream: https://github.com/ZeroTricks/lumo-tamer — l'auteur a déjà annoncé porter lumo-tamer vers la nouvelle API (`README` L17-18). **Watcher ses commits** avant de coder nous-mêmes.
- Annonce Reddit citée: r/lumo — API support "coming".
- Un cron de veille est en place (veille-lumo-tamer).

## Comment synchroniser le fork

```bash
cd /opt/data/projects/lumo-tamer
git fetch upstream
git checkout main
git merge upstream/main   # fast-forward si aucune divergence
git push origin main
```

Remote: origin = Hichiro6/lumo-tamer (push), upstream = ZeroTricks/lumo-tamer (fetch).

## Local ( validating setup )

- Clone: /opt/data/projects/lumo-tamer (branche main, à jour du fork 02/12/2026)
- Build TS OK, 374/374 tests unitaires verts (Node 26, 16 s).
- Le binaire Go (auth login) non compilé localement (Go absent) — utiliser docker/Dockerfile ou installer Go si besoin d'auth par login.

Génération: Hermes (agent homelab de Jordan), 02/12/2026.
