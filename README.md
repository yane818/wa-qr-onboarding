# Connexion WhatsApp → Assistant IA (n8n + WAHA) par QR code

Chaque visiteur ouvre la page, scanne **son propre** QR code avec WhatsApp, et son compte est créé automatiquement. L'assistant IA (workflow n8n) répond ensuite sur **son** numéro. Interface en français avec bouton العربية.

## Fonctionnement

```
Navigateur ──► app (server.js) ──► waha-1 … waha-N   (WAHA Core, 1 numéro par conteneur)
                    ▲    │ /hook/i  (événements, session renommée)
                    │    ▼
   n8n ── /waha ────┘   n8n "WAHA Trigger"
```

- WAHA Core n'accepte qu'une session (`default`) par conteneur → on lance **N conteneurs** = N numéros.
- Chaque compte reçoit une session virtuelle unique (ex. `u3f9a1c2e`). L'app renomme `default` → `u3f9a1c2e` dans les événements envoyés à n8n.
- `/waha` est un proxy compatible WAHA : n8n envoie `session: u3f9a1c2e`, l'app route vers le bon conteneur. Le workflow n'a rien à changer (il utilise déjà `{{ $('WAHA Trigger').item.json.session }}`).
- Les URL des vocaux sont réécrites vers `PUBLIC_URL/waha/files/<i>/...` pour que le nœud "Download Voice" fonctionne.
- Si toutes les places sont prises, la page affiche « Toutes les places sont prises ». Une place se libère quand l'utilisateur se déconnecte, ou s'il retire l'appareil depuis son téléphone.

## Qui reçoit les réponses de l'IA

- Par défaut, **l'IA ne répond à personne**. Les messages des clients non autorisés ne sont pas envoyés à n8n.
- Dans une conversation WhatsApp (depuis le téléphone), le propriétaire écrit **`#start`** → l'IA répond à ce client (y compris à son dernier message en attente, s'il date de moins d'1 h). **`#stop`** → l'IA s'arrête. Le message de commande est supprimé pour tout le monde.
- Variantes acceptées : `#ia on` / `#ia off`, `#ai on` / `#ai off`.
- La page (après connexion) affiche la liste des contacts avec un bouton Activer / Arrêter, et permet d'autoriser un numéro à l'avance.
- Sécurité : le proxy `/waha` refuse aussi tout envoi de l'IA vers un chat non autorisé (réponse `{"skipped":true}`).
- Les groupes sont ignorés.

## Déploiement Coolify (Docker Compose)

1. Ressource → **Build Pack : Docker Compose**, fichier `/docker-compose.yml`.
2. Domaine du service **app** : `https://qr.smartiadev.cloud` (port 3000).
3. Variables : `PUBLIC_URL`, `WAHA_API_KEY`, `N8N_WEBHOOK_URL` (voir `.env.example`).
4. Deploy.

Nombre de places : `node gen-compose.js 8` (8 par défaut, ~150–300 Mo de RAM par conteneur WAHA NOWEB).

## Dans n8n

- Credential **WAHA account** → Host URL : `https://qr.smartiadev.cloud/waha` (même API key).
- Activer le workflow (**Publish / Active**).

## API

| Méthode | Chemin | Rôle |
|---|---|---|
| POST | `/api/connect` | crée le compte + réserve un conteneur libre |
| GET | `/api/status` | statut + QR (base64) |
| POST | `/api/pair` | code de connexion par numéro |
| POST | `/api/logout` | déconnecte et libère la place |
| GET | `/api/config` | places libres / total |
| POST | `/hook/:i?k=…` | événements des conteneurs WAHA (interne) |
| * | `/waha/*` | proxy WAHA pour n8n (header `X-Api-Key`) |
