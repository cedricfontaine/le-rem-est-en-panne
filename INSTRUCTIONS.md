# Guide de déploiement - le-rem-est-en-panne.ca

Ce guide détaille toutes les étapes pour déployer le site sur Google Cloud Platform.

## Table des matières

1. [Prérequis](#prérequis)
2. [Configuration GCP](#configuration-gcp)
3. [Configuration Firebase/Firestore](#configuration-firebasefirestore)
4. [Déploiement sur Cloud Run](#déploiement-sur-cloud-run)
5. [Configuration du domaine](#configuration-du-domaine)
6. [Configuration Twilio](#configuration-twilio)
7. [Configuration Cloud Scheduler (Agora RSS)](#configuration-cloud-scheduler-agora-rss)
8. [Configuration Cloud Scheduler (Notifications différées)](#configuration-cloud-scheduler-notifications-différées)
9. [Saisie des maintenances](#saisie-des-maintenances)
10. [Vue rapide sur mobile (PWA)](#vue-rapide-sur-mobile-pwa)
11. [Notifications push Android](#notifications-push-android)
12. [API Status pour applications tierces](#api-status-pour-applications-tierces-ex-ios)
13. [Coûts estimés](#coûts-estimés)
14. [Troubleshooting](#troubleshooting)

---

## Prérequis

### Outils à installer

1. **Node.js 20+**
   ```bash
   # Avec nvm (recommandé)
   nvm install 20
   nvm use 20
   ```

2. **Google Cloud CLI**
   ```bash
   # macOS avec Homebrew
   brew install --cask google-cloud-sdk
   
   # Initialiser gcloud
   gcloud init
   ```

3. **Firebase CLI**
   ```bash
   npm install -g firebase-tools
   firebase login
   ```

### Comptes requis

- Compte Google Cloud Platform avec facturation activée
- Compte Twilio (pour recevoir les SMS)

---

## Configuration GCP

### 1. Créer un nouveau projet

```bash
# Créer le projet
gcloud projects create rem-status-prod --name="REM Status"

# Définir comme projet par défaut
gcloud config set project rem-status-prod
```

> ⚠️ **IMPORTANT**: Activer la facturation via https://console.cloud.google.com/billing AVANT de continuer.

### 2. Activer les APIs nécessaires

```bash
gcloud services enable \
  cloudbuild.googleapis.com \
  run.googleapis.com \
  firestore.googleapis.com \
  secretmanager.googleapis.com \
  artifactregistry.googleapis.com
```

### 3. Créer un compte de service

```bash
# Créer le compte de service
gcloud iam service-accounts create rem-app \
  --display-name="REM Application Service Account"

# Donner les permissions Firestore
gcloud projects add-iam-policy-binding rem-status-prod \
  --member="serviceAccount:rem-app@rem-status-prod.iam.gserviceaccount.com" \
  --role="roles/datastore.user"

# Donner les permissions pour lire les logs Cloud Run (pour les stats de trafic)
# Note: roles/logging.viewer donne accès à TOUS les logs du projet.
# Pour plus de sécurité, vous pourriez créer un rôle custom avec accès limité.
gcloud projects add-iam-policy-binding rem-status-prod \
  --member="serviceAccount:rem-app@rem-status-prod.iam.gserviceaccount.com" \
  --role="roles/logging.viewer"

# Générer la clé JSON
gcloud iam service-accounts keys create ./service-account-key.json \
  --iam-account=rem-app@rem-status-prod.iam.gserviceaccount.com
```

> ⚠️ **IMPORTANT**: Ne jamais commiter `service-account-key.json` dans Git!

---

## Configuration Firebase/Firestore

### 1. Ajouter Firebase au projet GCP (via console web)

> ℹ️ La méthode la plus fiable est via la console web plutôt que le CLI.

1. Aller sur https://console.firebase.google.com/
2. Cliquer sur **"Ajouter un projet"** ou **"Commencer"**
3. Sélectionner le projet GCP existant **rem-status-prod**
4. Suivre les étapes (désactiver Google Analytics si non nécessaire)

### 2. Créer la base Firestore

1. Dans la console Firebase, cliquer sur **Firestore Database** dans le menu
2. Cliquer sur **Créer une base de données**
3. Choisir **Mode Production**
4. Sélectionner la région **northamerica-northeast1 (Montréal)**
5. Cliquer sur **Créer**

### 3. Initialiser Firebase dans le projet

```bash
cd /chemin/vers/rempanne

# Associer le projet
firebase use rem-status-prod

# Initialiser Firestore
firebase init firestore
```

Quand demandé:
- **Firestore Rules file**: `firestore.rules`
- **Firestore indexes file**: `firestore.indexes.json`
- Si demandé d'écraser les fichiers existants: **Non**

### 4. Déployer les règles et index

```bash
firebase deploy --only firestore
```

### 5. Initialiser le document de statut

Dans la console Firebase (https://console.firebase.google.com):

1. Aller dans **Firestore Database**
2. Cliquer sur **+ Commencer une collection**
3. **ID de la collection**: `status`
4. Cliquer **Suivant**
5. **ID du document**: `current`
6. Ajouter les champs suivants:

| Champ | Type | Valeur |
|-------|------|--------|
| `globalStatus` | string | `ok` |
| `hasActiveIncident` | boolean | `false` |
| `hasActiveMaintenance` | boolean | `false` |
| `activeIncidentsCount` | number | `0` |
| `activeMaintenancesCount` | number | `0` |
| `activeUserReports` | number | `0` |
| `affectedSections` | array | *(laisser vide)* |
| `lastUpdate` | timestamp | *(sélectionner date actuelle)* |

7. Cliquer **Enregistrer**

> Les collections `incidents`, `maintenances`, `userReports`, `contactMessages`, `fcmTokens` et `notificationLogs` sont créées automatiquement par l'application à la première écriture.

### 6. Activer Firebase Cloud Messaging (pour les notifications push Android)

1. Dans la console Firebase, aller dans **Build → Cloud Messaging**
2. Vérifier que l'API est activée (elle l'est par défaut pour les nouveaux projets)
3. Aller dans **Project Settings → Your apps → Add app (Android)**
   - **Package name**: `ca.leremestenpanne.remstatus`
   - Télécharger le fichier `google-services.json` généré
   - Placer ce fichier dans `android-app/app/google-services.json` (**ne jamais commiter ce fichier**)

### 7. Configurer le compte de service Firebase Admin SDK pour FCM

> ⚠️ **IMPORTANT** : Le compte de service `rem-app` **ne peut pas** envoyer des notifications FCM même avec le rôle `firebase.sdkAdminServiceAgent`. Il faut utiliser le compte de service `firebase-adminsdk` créé automatiquement par Firebase, qui est le seul à avoir les permissions effectives pour l'API FCM HTTP v1.

```bash
# Générer une clé pour le compte firebase-adminsdk (créé automatiquement par Firebase)
gcloud iam service-accounts keys create ./service-account-key.json \
  --iam-account=firebase-adminsdk-fbsvc@rem-status-prod.iam.gserviceaccount.com

# Créer (ou mettre à jour) le secret GCP avec cette clé
gcloud secrets create firebase-service-account \
  --data-file=./service-account-key.json
# Si le secret existe déjà :
# gcloud secrets versions add firebase-service-account --data-file=./service-account-key.json
```

> Ce compte de service (`firebase-adminsdk-fbsvc@...`) est configuré par Firebase avec les droits `cloudmessaging.messages.create` nécessaires pour l'envoi FCM. C'est lui qui doit être dans le secret `firebase-service-account`.

---

## Déploiement sur Cloud Run

### Architecture

- **Artifact Registry**: `northamerica-northeast1` (stockage des images Docker)
- **Cloud Run**: `us-central1` (pour supporter le domain mapping)
- **Firestore**: `northamerica-northeast1` (Montréal)

> ℹ️ Le domain mapping n'est pas disponible dans toutes les régions Cloud Run. On utilise `us-central1` pour le service, mais Firestore reste à Montréal.

### 1. Créer le repository Artifact Registry

```bash
gcloud artifacts repositories create rem-images \
  --repository-format=docker \
  --location=northamerica-northeast1
```

### 2. Configurer les secrets

```bash
# Créer le secret pour le service account Firebase
gcloud secrets create firebase-service-account \
  --data-file=./service-account-key.json

# Créer le secret pour Twilio Auth Token
# Remplacer VOTRE_TWILIO_AUTH_TOKEN par votre vrai token
echo -n "VOTRE_TWILIO_AUTH_TOKEN" | gcloud secrets create twilio-auth-token --data-file=-

# Créer le secret pour Agora RSS Cron Token (pour authentifier les requêtes Cloud Scheduler)
# Générer un token aléatoire sécurisé (ex: openssl rand -hex 32)
echo -n "VOTRE_AGORA_RSS_CRON_TOKEN" | gcloud secrets create agora-rss-cron-token --data-file=-

# Créer le secret pour les notifications différées (cron toutes les minutes)
echo -n "VOTRE_DEFERRED_NOTIF_CRON_TOKEN" | gcloud secrets create deferred-notif-cron-token --data-file=-

# Créer le secret pour la clé API Status (apps tierces, ex. iOS)
# Générer une clé : openssl rand -hex 24
# (Si vous n'utilisez pas encore d'app tierce, une valeur factice suffit ; le CI exige que le secret existe.)
echo -n "VOTRE_STATUS_API_KEY" | gcloud secrets create status-api-key --data-file=-

# Donner accès aux secrets au compte de service Cloud Run
gcloud secrets add-iam-policy-binding firebase-service-account \
  --member="serviceAccount:rem-app@rem-status-prod.iam.gserviceaccount.com" \
  --role="roles/secretmanager.secretAccessor"

gcloud secrets add-iam-policy-binding twilio-auth-token \
  --member="serviceAccount:rem-app@rem-status-prod.iam.gserviceaccount.com" \
  --role="roles/secretmanager.secretAccessor"

gcloud secrets add-iam-policy-binding agora-rss-cron-token \
  --member="serviceAccount:rem-app@rem-status-prod.iam.gserviceaccount.com" \
  --role="roles/secretmanager.secretAccessor"

gcloud secrets add-iam-policy-binding deferred-notif-cron-token \
  --member="serviceAccount:rem-app@rem-status-prod.iam.gserviceaccount.com" \
  --role="roles/secretmanager.secretAccessor"

gcloud secrets add-iam-policy-binding status-api-key \
  --member="serviceAccount:rem-app@rem-status-prod.iam.gserviceaccount.com" \
  --role="roles/secretmanager.secretAccessor"
```

> ⚠️ **IMPORTANT**: Ne jamais commiter votre Auth Token Twilio dans le code!

### 3. Builder l'image

```bash
# Se positionner dans le dossier du projet
cd /chemin/vers/rempanne

# Builder l'image (peut prendre 2-5 minutes)
gcloud builds submit --tag northamerica-northeast1-docker.pkg.dev/rem-status-prod/rem-images/rem-app:latest
```

### 4. Déployer sur Cloud Run (us-central1)

```bash
gcloud run deploy rem-app \
  --image northamerica-northeast1-docker.pkg.dev/rem-status-prod/rem-images/rem-app:latest \
  --platform managed \
  --region us-central1 \
  --allow-unauthenticated \
  --service-account rem-app@rem-status-prod.iam.gserviceaccount.com \
  --set-secrets="FIREBASE_SERVICE_ACCOUNT=firebase-service-account:latest,TWILIO_AUTH_TOKEN=twilio-auth-token:latest,FACEBOOK_INGEST_TOKEN=facebook-ingest-token:latest,APIFY_API_TOKEN=apify-api-token:latest,GEMINI_API_KEY=gemini-api-key:latest,AGORA_RSS_CRON_TOKEN=agora-rss-cron-token:latest,DEFERRED_NOTIF_CRON_TOKEN=deferred-notif-cron-token:latest,STATUS_API_KEY=status-api-key:latest" \
  --set-env-vars="NEXT_PUBLIC_BASE_URL=https://www.le-rem-est-en-panne.ca" \
  --memory 512Mi \
  --cpu 1 \
  --min-instances 0 \
  --max-instances 10 \
  --concurrency 80
```

### 5. Obtenir l'URL du service

```bash
gcloud run services describe rem-app --region us-central1 --format="value(status.url)"
```

Vous obtiendrez une URL comme: `https://rem-app-786073240881.us-central1.run.app`

---

## Configuration du domaine

### Option 1: Avec un registrar supportant CNAME (OVH, Namecheap, etc.)

#### 1. Créer le domain mapping dans Cloud Run

```bash
# Mapper le domaine www
gcloud beta run domain-mappings create \
  --service rem-app \
  --domain www.le-rem-est-en-panne.ca \
  --region us-central1
```

Cette commande affichera les enregistrements DNS à configurer:
```
NAME  RECORD TYPE  CONTENTS
www   CNAME        ghs.googlehosted.com.
```

#### 2. Configurer le DNS chez votre registrar (exemple OVH)

Dans la zone DNS de votre domaine:

1. **Pour www.le-rem-est-en-panne.ca** (CNAME):
   ```
   Type: CNAME
   Sous-domaine: www
   Cible: ghs.googlehosted.com.
   ```

2. **Pour le domaine racine le-rem-est-en-panne.ca** (redirection):
   - Aller dans **Domaines > Redirection**
   - Source: `le-rem-est-en-panne.ca`
   - Cible: `https://www.le-rem-est-en-panne.ca`
   - Type: Redirection permanente (301)

#### 3. Vérifier le statut du certificat SSL

```bash
gcloud beta run domain-mappings describe \
  --domain www.le-rem-est-en-panne.ca \
  --region us-central1
```

Le certificat SSL sera provisionné automatiquement une fois le DNS propagé (5 minutes à quelques heures).

### Option 2: Mapper aussi le domaine racine (sans www)

```bash
gcloud beta run domain-mappings create \
  --service rem-app \
  --domain le-rem-est-en-panne.ca \
  --region us-central1
```

Cette commande donnera les enregistrements A/AAAA à ajouter:
```
NAME  RECORD TYPE  CONTENTS
      A            xxx.xxx.xxx.xxx
      AAAA         xxxx:xxxx:xxxx::xxxx
```

Dans OVH, ajoutez ces enregistrements pour le sous-domaine vide (@).

---

## Configuration Twilio

### 1. Créer un compte Twilio

1. Aller sur https://www.twilio.com/
2. Créer un compte
3. Acheter un numéro de téléphone canadien

### 2. Configurer le webhook

1. Aller dans **Phone Numbers** → **Manage** → **Active Numbers**
2. Cliquer sur votre numéro
3. Dans la section **Messaging**:
   - **A MESSAGE COMES IN**: Webhook
   - **URL**: `https://www.le-rem-est-en-panne.ca/api/webhook`
   - **HTTP Method**: POST

### 3. Obtenir le Auth Token

1. Aller sur le Dashboard Twilio
2. Copier le **Auth Token**
3. Mettre à jour le secret GCP si nécessaire:

```bash
echo -n "VOTRE_NOUVEAU_AUTH_TOKEN" | gcloud secrets versions add twilio-auth-token --data-file=-
```

### 4. S'inscrire aux alertes REM

Inscrire votre numéro Twilio aux alertes SMS du REM:
- Aller sur https://rem.info/fr/alertes
- Choisir les lignes à surveiller
- Entrer votre numéro Twilio

---

## Configuration Cloud Scheduler (Agora RSS)

Cloud Scheduler appelle automatiquement l'endpoint RSS d'AgoraMTL toutes les 5 minutes pour ingérer les nouveaux posts mentionnant le REM.

### 1. Activer l'API Cloud Scheduler

```bash
gcloud services enable cloudscheduler.googleapis.com
```

### 2. Créer le job Cloud Scheduler

```bash
# Récupérer le token depuis le secret
AGORA_TOKEN=$(gcloud secrets versions access latest --secret=agora-rss-cron-token)

# Créer le job (toutes les 5 minutes)
# Le token est passé via un header personnalisé. NE PAS le mettre dans l'URL :
# Cloud Run journalise l'URI complète (query string incluse) dans Cloud Logging,
# ce qui exposerait le token à tout détenteur de roles/logging.viewer (voir issue #130).
gcloud scheduler jobs create http agora-rss-cron \
  --location=us-central1 \
  --schedule="*/5 * * * *" \
  --uri="https://www.le-rem-est-en-panne.ca/api/cron/agora-rss" \
  --http-method=GET \
  --headers="X-Agora-RSS-Cron-Token=${AGORA_TOKEN}" \
  --time-zone="America/Montreal" \
  --description="Fetch AgoraMTL RSS feed every 5 minutes to ingest REM-related posts"
```

### 3. Mettre à jour le job existant (si déjà créé)

Si le job existe déjà mais avec une mauvaise configuration d'authentification:

```bash
# Récupérer le token depuis le secret
AGORA_TOKEN=$(gcloud secrets versions access latest --secret=agora-rss-cron-token)

# Mettre à jour le job : URI sans query string + token dans un header.
# Réinitialiser --uri sans le query param est ce qui retire l'ancien ?token= des logs.
gcloud scheduler jobs update http agora-rss-cron \
  --location=us-central1 \
  --uri="https://www.le-rem-est-en-panne.ca/api/cron/agora-rss" \
  --update-headers="X-Agora-RSS-Cron-Token=${AGORA_TOKEN}"
```

### 4. Tester le job manuellement

```bash
gcloud scheduler jobs run agora-rss-cron --location=us-central1
```

### 5. Vérifier les logs

Les logs sont disponibles dans Cloud Run:
```bash
gcloud run services logs read rem-app --region=us-central1 --limit=50
```

Rechercher les logs avec `[Agora RSS]` pour voir les résultats de l'ingestion.

### 6. Dépannage - Erreur 401 (Unauthorized)

Si vous obtenez une erreur 401, vérifiez:

1. **Vérifier que le secret existe et contient le bon token:**
   ```bash
   gcloud secrets versions access latest --secret=agora-rss-cron-token
   ```

2. **Vérifier que Cloud Run a bien le secret configuré:**
   ```bash
   gcloud run services describe rem-app --region=us-central1 --format="value(spec.template.spec.containers[0].env)"
   ```
   Vous devriez voir `AGORA_RSS_CRON_TOKEN` dans la liste.

3. **Vérifier que le token dans Cloud Scheduler correspond au secret:**
   ```bash
   # Token dans le secret
   SECRET_TOKEN=$(gcloud secrets versions access latest --secret=agora-rss-cron-token)
   echo "Secret token: $SECRET_TOKEN"
   
   # Token dans Cloud Scheduler (header X-Agora-RSS-Cron-Token)
   gcloud scheduler jobs describe agora-rss-cron --location=us-central1 --format="value(httpTarget.headers)"
   ```
   Les deux doivent être identiques.

4. **Si le secret n'est pas configuré dans Cloud Run, redéployer:**
   ```bash
   gcloud run deploy rem-app \
     --image northamerica-northeast1-docker.pkg.dev/rem-status-prod/rem-images/rem-app:latest \
     --region us-central1 \
     --set-secrets="FIREBASE_SERVICE_ACCOUNT=firebase-service-account:latest,TWILIO_AUTH_TOKEN=twilio-auth-token:latest,AGORA_RSS_CRON_TOKEN=agora-rss-cron-token:latest,DEFERRED_NOTIF_CRON_TOKEN=deferred-notif-cron-token:latest,STATUS_API_KEY=status-api-key:latest"
   ```

5. **Vérifier les logs Cloud Run pour voir le message d'erreur détaillé:**
   ```bash
   gcloud run services logs read rem-app --region=us-central1 --limit=20 | grep "Agora RSS"
   ```

### 7. Scrape quotidien de l'état du service REM (intégré à ce job)

En plus de l'ingestion RSS, ce même job déclenche **une fois par jour** un scrape de la page officielle [État du service du REM](https://rem.info/fr/se-deplacer/etat-du-service) (FR + EN). Les **interruptions de service planifiées** y sont enregistrées dans la collection `maintenances`.

- Aucun job ni secret supplémentaire : le scrape est intégré au cron Agora RSS (`/api/cron/agora-rss`).
- Le scrape ne s'exécute qu'à la première invocation de chaque nouvelle journée (heure de Montréal), via un marqueur `lastRemScrapeDate` sur `status/current`.
- Les entrées sont dédupliquées par `externalId` (date de début + stations) et marquées `source: "rem-scrape"`, donc les maintenances créées manuellement ne sont jamais touchées.
- Un échec du scrape n'affecte jamais l'ingestion RSS (il est isolé dans un `try/catch`).

Pour suivre les résultats, rechercher les logs `[REM Scrape]` :
```bash
gcloud run services logs read rem-app --region=us-central1 --limit=50 | grep "REM Scrape"
```

---

## Configuration Cloud Scheduler (Notifications différées)

Quand un incident démarre, les utilisateurs dont le créneau horaire commence **plus tard dans la journée** sont mis en attente dans la collection Firestore `pendingNotifications`. Un job Cloud Scheduler appelle l'endpoint toutes les minutes pour envoyer ces notifications au bon moment.

### 1. Créer le secret

```bash
# Générer un token sécurisé
DEFERRED_TOKEN=$(openssl rand -hex 32)
echo -n "$DEFERRED_TOKEN" | gcloud secrets create deferred-notif-cron-token --data-file=-

# Donner accès au compte de service
gcloud secrets add-iam-policy-binding deferred-notif-cron-token \
  --member="serviceAccount:rem-app@rem-status-prod.iam.gserviceaccount.com" \
  --role="roles/secretmanager.secretAccessor"
```

> Si le secret existe déjà (ex. lors d'un redéploiement) :
> ```bash
> gcloud secrets versions add deferred-notif-cron-token --data-file=-
> ```

### 2. Ajouter le secret à Cloud Run

Redéployer en incluant `DEFERRED_NOTIF_CRON_TOKEN` dans `--set-secrets` (voir la section [Déploiement sur Cloud Run](#déploiement-sur-cloud-run)).

### 3. Créer le job Cloud Scheduler

```bash
DEFERRED_TOKEN=$(gcloud secrets versions access latest --secret=deferred-notif-cron-token)

# Le token est passé via un header personnalisé (pas dans l'URL — voir issue #130).
gcloud scheduler jobs create http deferred-notifications-cron \
  --location=us-central1 \
  --schedule="* * * * *" \
  --uri="https://www.le-rem-est-en-panne.ca/api/cron/deferred-notifications" \
  --http-method=GET \
  --headers="X-Deferred-Notif-Cron-Token=${DEFERRED_TOKEN}" \
  --time-zone="America/Montreal" \
  --description="Send deferred push notifications when a user's commute timeslot starts"
```

### 4. Mettre à jour le job existant

```bash
DEFERRED_TOKEN=$(gcloud secrets versions access latest --secret=deferred-notif-cron-token)

gcloud scheduler jobs update http deferred-notifications-cron \
  --location=us-central1 \
  --uri="https://www.le-rem-est-en-panne.ca/api/cron/deferred-notifications" \
  --update-headers="X-Deferred-Notif-Cron-Token=${DEFERRED_TOKEN}"
```

### 5. Tester manuellement

```bash
gcloud scheduler jobs run deferred-notifications-cron --location=us-central1
```

### 6. Vérifier les logs

```bash
gcloud run services logs read rem-app --region=us-central1 --limit=50 | grep "push-deferred"
```

### Fonctionnement

```
Incident démarre (panne / perturbation)
        ↓
maybeSendNotifications() — tokens dont le créneau est futur → pendingNotifications
        ↓ (toutes les minutes)
GET /api/cron/deferred-notifications
        ↓
sendDeferredNotifications() — notifyAtMinutes <= maintenant → FCM → delete doc
        ↓
Incident résolu → pendingNotifications vidée immédiatement
```

Les envois différés apparaissent dans le tableau de bord admin avec le badge **différé** et l'analyticsLabel FCM `{status}_deferred`.

---

## Saisie des maintenances

Pour la V1, les maintenances sont saisies manuellement dans Firestore.

### Ajouter une maintenance

1. Aller sur https://console.firebase.google.com/
2. Sélectionner le projet **rem-status-prod**
3. Aller dans **Firestore Database**
4. Cliquer sur **+ Commencer une collection** (ou sélectionner `maintenances` si elle existe)
5. **ID de collection**: `maintenances`
6. Cliquer **Suivant**
7. Utiliser un **ID auto-généré** et remplir les champs:

| Champ | Type | Valeur exemple |
|-------|------|----------------|
| `title` | map | `{fr: "Travaux ligne Rive-Sud", en: "South Shore line work"}` |
| `description` | map | `{fr: "Service interrompu...", en: "Service interrupted..."}` |
| `affectedSections` | array | `["brossard_du-quartier", "du-quartier_panama"]` |
| `affectedStations` | array | `["brossard", "du-quartier", "panama"]` |
| `startDate` | timestamp | *(date de début)* |
| `endDate` | timestamp | *(date de fin)* |
| `isActive` | boolean | `false` |
| `createdAt` | timestamp | *(maintenant)* |

### IDs des sections disponibles

Référez-vous au fichier `data/rem-stations.json` pour la liste complète.

**Exemples courants**:
- `brossard_du-quartier` - Brossard à Du Quartier
- `gare-centrale_mcgill` - Gare Centrale à McGill
- `acadie_cote-de-liesse` - Acadie à Côte-de-Liesse (début branche Aéroport)
- `acadie_a40` - Acadie à A-40 (début branche Deux-Montagnes)

---

## Coûts estimés

| Service | Coût mensuel estimé |
|---------|---------------------|
| Cloud Run | ~2-5$ (faible trafic) |
| Firestore | ~0$ (free tier: 1GB, 50K lectures/jour) |
| Secrets Manager | ~0.10$ |
| Artifact Registry | ~0.10$ |
| **Total** | **~3-6$/mois** |

> Les coûts augmenteront avec le trafic. Cloud Run facture à l'utilisation.

---

## Troubleshooting

### Erreur de build: "npm ci requires package-lock.json"

Le Dockerfile utilise `npm install` au lieu de `npm ci`. Si vous voyez cette erreur, vérifiez que vous utilisez la dernière version du Dockerfile.

### Erreur de build: "next.config.ts not supported"

Next.js 14.x ne supporte pas `next.config.ts`. Utilisez `next.config.mjs` à la place.

### Erreur de build: "Set can only be iterated with es2015"

Vérifiez que `tsconfig.json` contient `"target": "es2017"`.

### Erreur de build: "Can't resolve '../../../data/rem-stations.json'"

Le chemin d'import dans `src/lib/stations.ts` doit être `../../data/rem-stations.json` (2 niveaux, pas 3).

### Erreur: "Domain mappings not allowed in northamerica-northeast1"

Le domain mapping n'est pas disponible dans toutes les régions. Utilisez `us-central1` pour Cloud Run:

```bash
gcloud run deploy rem-app \
  --image northamerica-northeast1-docker.pkg.dev/rem-status-prod/rem-images/rem-app:latest \
  --region us-central1 \
  --allow-unauthenticated
```

### 404 avec domaine custom via CNAME direct

Cloud Run ne reconnaît pas les requêtes venant de domaines custom via CNAME simple. Utilisez obligatoirement le domain mapping:

```bash
gcloud beta run domain-mappings create \
  --service rem-app \
  --domain www.le-rem-est-en-panne.ca \
  --region us-central1
```

Puis configurez le CNAME vers `ghs.googlehosted.com.`

### Page blanche sur l'URL racine (/)

Vérifiez que:
1. Le fichier `src/app/page.tsx` existe et redirige vers `/fr`
2. Le fichier `middleware.ts` est correctement configuré avec `localePrefix: "always"`
3. Le fichier `src/i18n/routing.ts` contient `localePrefix: "always"`

### Erreur Firebase CLI: "Permission denied"

Si `firebase init` échoue avec une erreur de permission:
1. Ajoutez-vous le rôle Firebase Admin:
   ```bash
   gcloud projects add-iam-policy-binding rem-status-prod \
     --member="user:VOTRE_EMAIL" \
     --role="roles/firebase.admin"
   ```
2. Ou utilisez la console web Firebase (recommandé)

### Le site affiche une erreur 500

1. Vérifier les logs Cloud Run:
   ```bash
   gcloud run services logs read rem-app --region us-central1
   ```

2. Vérifier que les secrets sont correctement configurés:
   ```bash
   gcloud run services describe rem-app --region us-central1 --format="yaml(spec.template.spec.containers[0].env)"
   ```

### Erreur Firestore: "Query requires an index"

Déployez les index Firestore:
```bash
firebase deploy --only firestore:indexes
```

### Le webhook Twilio ne fonctionne pas

1. Vérifier les logs pour les erreurs de signature:
   ```bash
   gcloud run services logs read rem-app --region us-central1 --filter="webhook"
   ```

2. Vérifier que l'URL du webhook est correcte dans Twilio

3. S'assurer que `NEXT_PUBLIC_BASE_URL` correspond exactement au domaine

### Notifications FCM échouent avec `messaging/mismatched-credential`

Malgré son nom trompeur, cette erreur peut signifier **deux choses différentes** :

1. **Erreur de permissions** (`Permission 'cloudmessaging.messages.create' denied`) : le secret `firebase-service-account` contient les credentials du compte `rem-app` au lieu du compte `firebase-adminsdk-fbsvc`. Solution : régénérer la clé avec le bon compte (voir section 7 ci-dessus) et mettre à jour le secret, puis redéployer Cloud Run.

2. **Vrai mismatch de projet** : les tokens FCM stockés dans Firestore appartiennent à un autre projet Firebase que celui utilisé par le serveur. Solution : vider la collection `fcmTokens` (`node scripts/wipe-fcm-tokens.js`) — les tokens se recréent automatiquement quand les utilisateurs ouvrent l'app.

Pour vérifier quel compte est dans le secret :
```bash
gcloud secrets versions access latest --secret=firebase-service-account --project=rem-status-prod \
  | python3 -c "import sys,json; d=json.load(sys.stdin); print(d['client_email'])"
# Doit afficher : firebase-adminsdk-fbsvc@rem-status-prod.iam.gserviceaccount.com
```

Pour tester l'envoi FCM manuellement :
```bash
FIREBASE_SERVICE_ACCOUNT=$(gcloud secrets versions access latest --secret=firebase-service-account --project=rem-status-prod) \
node scripts/send-test-notification.js
```

### Firestore retourne des erreurs de permission

1. Vérifier que le compte de service a le rôle `roles/datastore.user`
2. Vérifier que les règles Firestore sont déployées

### Le site est lent au premier chargement

C'est normal avec `min-instances: 0` (cold start). Pour améliorer:
```bash
gcloud run services update rem-app \
  --region us-central1 \
  --min-instances 1
```
> Note: Cela augmentera les coûts (~15$/mois)

---

## Mises à jour

Pour déployer une nouvelle version:

```bash
# Rebuilder l'image
gcloud builds submit --tag northamerica-northeast1-docker.pkg.dev/rem-status-prod/rem-images/rem-app:latest

# Redéployer sur Cloud Run
gcloud run deploy rem-app \
  --image northamerica-northeast1-docker.pkg.dev/rem-status-prod/rem-images/rem-app:latest \
  --region us-central1
```

---

## Nettoyage

### Supprimer un ancien déploiement dans une autre région

Si vous avez déployé dans `northamerica-northeast1` avant de passer à `us-central1`:

```bash
gcloud run services delete rem-app --region northamerica-northeast1 --quiet
```

---

## Développement local

```bash
# Installer les dépendances
npm install

# Créer un fichier .env.local
cat > .env.local << EOF
FIREBASE_SERVICE_ACCOUNT='{"type":"service_account",...}'
TWILIO_AUTH_TOKEN=your_token
NEXT_PUBLIC_BASE_URL=http://localhost:3000
EOF

# Lancer en développement
npm run dev
```

Le site sera disponible sur http://localhost:3000/fr

---

## Vue rapide sur mobile (PWA)

Le site est configuré comme **Progressive Web App** pour que les utilisateurs puissent l’ajouter à l’écran d’accueil (Android et iPhone) et avoir une vue rapide du statut REM.

- **Android** : menu (⋮) → « Ajouter à l’écran d’accueil »
- **iPhone** : Partager → « Sur l’écran d’accueil »

Un bandeau en bas de page invite les visiteurs mobiles à ajouter le site ; il peut être fermé et ne réapparaît pas pendant 7 jours.

### Icônes (optionnel)

Pour une meilleure apparence sur l’écran d’accueil, ajoutez dans `public/` :
- `icon-192.png` (192×192 px)
- `icon-512.png` (512×512 px)

Sans ces fichiers, le favicon est utilisé et l’ajout à l’écran d’accueil fonctionne quand même.

---

## Notifications push Android

Les notifications push sont envoyées via **Firebase Cloud Messaging (FCM)** quand le statut global change (panne, perturbation, retour à la normale, seuil de signalements).

### Fonctionnement

```
SMS Twilio / rapports utilisateurs / Facebook
        ↓
updateGlobalStatus() ou seuil manyReports (≥ 15 rapports/h)
        ↓
maybeSendNotifications(oldStatus, newStatus, affectedSections)
        ↓  lit fcmTokens, filtre par créneau horaire actif + sections affectées
        ├─ créneau actif → FCM immédiat → notificationLogs
        └─ créneau futur → pendingNotifications (envoi différé)
                ↓ (toutes les minutes via Cloud Scheduler)
        GET /api/cron/deferred-notifications
                ↓  notifyAtMinutes <= maintenant
        FCM → appareils Android → notificationLogs (deferred: true)
        ↓ incident résolu
        pendingNotifications vidée
```

### Collections Firestore

| Collection | Description |
|------------|-------------|
| `fcmTokens/{sha256(token)}` | `{ token, createdAt, lastSeen, preferences.stations[], preferences.timeslots[] }` — un doc par appareil |
| `notificationLogs/{auto}` | `{ timestamp, oldStatus, newStatus, totalTokens, attempted, sentCount, failureCount, deferred? }` — un doc par envoi |
| `pendingNotifications/{sha256(token)}` | `{ token, newStatus, oldStatus, affectedSections, notifyAtDay, notifyAtMinutes, createdAt }` — un doc par appareil en attente |

### Endpoint d'enregistrement

```
POST /api/push/register
Content-Type: application/json

{ "token": "<FCM_TOKEN>", "preferences": { "stations": ["mcgill", "gare-centrale"] } }
```

- Rate-limited : 10 requêtes / 10 minutes par IP
- Token : 1–300 caractères
- `stations` : IDs valides depuis `data/rem-stations.json`, max 19 items (tableau vide = toutes les alertes)

```
DELETE /api/push/register
{ "token": "<FCM_TOKEN>" }
```

### Tableau de bord admin

L'endpoint `GET /api/admin/notifications` (même token d'accès que les autres endpoints admin) retourne :

```json
{
  "registeredTokens": 142,
  "sentLast24h": 3450,
  "events": [
    { "timestamp": "...", "oldStatus": "ok", "newStatus": "panne", "sentCount": 138 }
  ]
}
```

Ces données s'affichent automatiquement dans la carte **Notifications Push** du tableau de bord admin (`/fr/admin/reports`).

### github-services.json en CI

Le fichier `google-services.json` doit être disponible pour compiler l'app. En CI (GitHub Actions), ajoutez-le comme secret :

```bash
# Encoder en base64
base64 -i android-app/app/google-services.json | pbcopy
```

Puis dans **GitHub → Settings → Secrets → Actions** : ajouter `GOOGLE_SERVICES_JSON` avec la valeur base64. Mettre à jour `.github/workflows/deploy-android.yml` pour décoder et placer le fichier avant la compilation :

```yaml
- name: Write google-services.json
  run: echo "${{ secrets.GOOGLE_SERVICES_JSON }}" | base64 --decode > android-app/app/google-services.json
```

---

## API Status pour applications tierces (ex. iOS)

L’endpoint **GET** `https://www.le-rem-est-en-panne.ca/api/status` (ou votre `NEXT_PUBLIC_BASE_URL/api/status`) retourne le statut REM en JSON. Il est protégé par **rate limiting** :

- **Sans clé** : 120 requêtes/minute par IP (suffisant pour le site web).
- **Avec clé API** : 200 requêtes/minute par clé (pour une app dédiée).

### Activer une clé pour l’app iOS

1. **Créer le secret dans Google Cloud** (une seule fois), puis le déploiement CI l’injecte automatiquement :
   ```bash
   # Générer une clé (ex. 24 bytes en hex)
   openssl rand -hex 24

   # Créer le secret (remplacer par la valeur générée ci‑dessus)
   echo -n "LA_CLE_GENEREE" | gcloud secrets create status-api-key --data-file=-

   # Donner accès au compte de service Cloud Run
   gcloud secrets add-iam-policy-binding status-api-key \
     --member="serviceAccount:rem-app@rem-status-prod.iam.gserviceaccount.com" \
     --role="roles/secretmanager.secretAccessor"
   ```
   Le workflow GitHub (`.github/workflows/deploy.yml`) utilise déjà `STATUS_API_KEY=status-api-key:latest` dans `--set-secrets` ; au prochain déploiement la clé sera disponible.

2. **Transmettre la clé au développeur de l’app**. L’app doit l’envoyer à chaque requête :
   - En-tête : **`Authorization: Bearer <STATUS_API_KEY>`**
   - Ou en-tête : **`X-Status-API-Key: <STATUS_API_KEY>`**

3. **Recommandations pour l’app** : ne pas poller plus d’une fois toutes les 15–30 secondes pour rester sous la limite et limiter la charge. En cas d’abus ou de clé compromise, changer `STATUS_API_KEY` et mettre à jour l’app.

### Exemples cURL et réponse API

**Requête sans clé (navigateur, script basique) :**
```bash
curl -s "https://www.le-rem-est-en-panne.ca/api/status"
```

**Requête avec clé API (Bearer) :**
```bash
curl -s -H "Authorization: Bearer VOTRE_STATUS_API_KEY" \
  "https://www.le-rem-est-en-panne.ca/api/status"
```

**Requête avec clé API (header dédié) :**
```bash
curl -s -H "X-Status-API-Key: VOTRE_STATUS_API_KEY" \
  "https://www.le-rem-est-en-panne.ca/api/status"
```

**En cas de rate limit (429) :**
```json
{"error":"Too many requests"}
```

**Exemple de réponse réussie (200) :**
```json
{
  "status": {
    "globalStatus": "ok",
    "hasActiveIncident": false,
    "hasActiveMaintenance": true,
    "activeIncidentsCount": 0,
    "activeMaintenancesCount": 1,
    "activeUserReports": 2,
    "affectedSections": ["cote-de-liesse_montpellier", "montpellier_du-ruisseau"],
    "lastUpdate": "2026-02-15T14:30:00.000Z"
  },
  "activeIncidents": [],
  "activeMaintenances": [
    {
      "id": "abc123",
      "title": { "fr": "Interruption planifiée", "en": "Planned interruption" },
      "description": { "fr": "Interruption entre Côte-de-Liesse et Deux-Montagnes. Navettes disponibles.", "en": "Interruption between Côte-de-Liesse and Deux-Montagnes. Shuttles available." },
      "affectedSections": ["cote-de-liesse_montpellier", "montpellier_du-ruisseau"],
      "affectedStations": ["cote-de-liesse", "montpellier", "deux-montagnes"],
      "startDate": "2026-02-15T02:00:00.000Z",
      "endDate": "2026-02-15T10:30:00.000Z",
      "isActive": true,
      "createdAt": "2026-02-01T12:00:00.000Z"
    }
  ],
  "userReportsCount": 2,
  "userReportsRawCount": 2,
  "userReportsByType": { "panne": 1, "retard": 1, "autre": 0 },
  "userReportsOverview": {
    "cote-de-liesse": { "panne": 1, "retard": 0, "autre": 0 },
    "general": { "panne": 0, "retard": 1, "autre": 0 }
  },
  "socialReportsCount": 0,
  "recentHistory": []
}
```

- **`status.globalStatus`** : `"ok"` | `"perturbation"` | `"panne"` | `"maintenance"`.
- **`status.affectedSections`** : identifiants de tronçons (ex. `cote-de-liesse_montpellier`) à afficher sur la carte.
- **`activeIncidents`** / **`activeMaintenances`** : listes détaillées ; les dates sont en ISO 8601 (UTC).

---

## Application Android (REM Status)

Une application Android WebView est fournie dans le dossier **`android-app/`**. Elle affiche le site dans une fenêtre intégrée. Voir `android-app/README.md` pour compiler et publier.

### Politique de confidentialité (Play Store)

Pour la fiche Play Store, utilisez l’URL de la politique de confidentialité :

- **FR** : `https://www.le-rem-est-en-panne.ca/fr/privacy`
- **EN** : `https://www.le-rem-est-en-panne.ca/en/privacy`

Ces pages décrivent la confidentialité du site et de l’app (WebView, pas de collecte propre ; évolution possible avec notifications push).

### Déployer l’app Android vers le Play Store depuis la CI (GCP / GitHub Actions)

Sur chaque push vers `main` qui modifie `android-app/`, le workflow **Deploy** peut construire un AAB signé et l’envoyer sur la piste **Internal testing** du Play Store. Pour activer cela, configurez les secrets GitHub et le compte de service Play.

#### 1. Clé de signature (upload key) pour Play App Signing

Si vous utilisez **Play App Signing** (recommandé), vous signez l’AAB avec une **upload key** ; Google conserve la clé de signature de l’app.

- Créer un keystore (une fois) :
  ```bash
  keytool -genkey -v -keystore rem-status-upload.keystore -alias upload -keyalg RSA -keysize 2048 -validity 10000
  ```
- Exporter en base64 pour le secret (sur votre machine) :
  ```bash
  base64 -i rem-status-upload.keystore | pbcopy
  ```
- Dans **GitHub** → dépôt → **Settings** → **Secrets and variables** → **Actions**, créer les secrets :

| Secret | Description |
|--------|-------------|
| `PLAY_STORE_UPLOAD_KEYSTORE_BASE64` | Contenu du fichier keystore encodé en base64 (coller le résultat du `base64` ci‑dessus). |
| `PLAY_STORE_KEYSTORE_PASSWORD` | Mot de passe du keystore. |
| `PLAY_STORE_KEY_ALIAS` | Alias de la clé (ex. `upload`). |
| `PLAY_STORE_KEY_PASSWORD` | Mot de passe de la clé (souvent identique au keystore). |

Sans ces secrets, la CI construit uniquement un APK debug et le met en artifact ; elle n’envoie rien au Play Store.

#### 2. Compte de service pour l’API Google Play

- Dans **Google Cloud Console** (même projet `rem-status-prod` ou autre) : **IAM** → **Comptes de service** → **Créer un compte de service** (ex. `play-store-upload`). Ne pas lui donner de rôles GCP particuliers.
- Créer une **clé JSON** pour ce compte et télécharger le fichier.
- Dans **Play Console** : [Configuration](https://play.google.com/console/developers) → **Accès à l’API** → lier le projet Google Cloud si besoin → **Inviter des utilisateurs** → ajouter l’adresse e‑mail du compte de service (ex. `play-store-upload@rem-status-prod.iam.gserviceaccount.com`) et lui accorder au minimum **« Gérer les versions en test interne »** (ou « Gérer les versions en production » si vous voulez publier en prod depuis la CI).
- Dans les secrets GitHub, ajouter :
  - **`PLAY_STORE_SERVICE_ACCOUNT_JSON`** : contenu **texte** du fichier JSON du compte de service (tout le JSON, pas en base64).

Une fois ces secrets en place, à chaque merge sur `main` qui touche `android-app/`, la CI :

1. Décode le keystore, configure la signature release dans le projet.
2. Lance `./gradlew bundleRelease` et produit un AAB signé.
3. Envoie l’AAB au Play Store sur la piste **internal** avec le statut **completed** (visible tout de suite pour les testeurs internes).

Pour envoyer en **production** ou en **brouillon** depuis la CI, modifier dans `.github/workflows/deploy.yml` le job `android` : `track: production` (ou `alpha` / `beta`) et éventuellement `status: draft` pour laisser la mise en ligne manuelle depuis la Play Console.

---

## Support

Pour toute question ou problème:
1. Vérifier les logs Cloud Run
2. Consulter la documentation GCP
3. Ouvrir une issue sur le repository
