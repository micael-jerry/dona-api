# Architecture Cible & Plan d'Implémentation — Dona API

> **Document d'Architecture Logicielle & Feuille de Route Produit (Web & Mobile)**  
> **Objectif** : Transformer `dona-api` d'un prototype fonctionnel en une plateforme de mobilité collaborative robuste, utilisable en conditions réelles, prête pour une application mobile (mode conduite, speedomètre, télémétrie, hors-ligne) et opérable **à 100 % sur des technologies open-source et des offres gratuites (Zero-Cost Stack)**.

---

## Table des matières

1. [Audit Critique de l'Existant](#1-audit-critique-de-lexistant)
2. [Vision Architecturale Cible](#2-vision-architecturale-cible)
3. [Stack Infrastructure & Services 100 % Gratuits](#3-stack-infrastructure--services-100--gratuits)
4. [Cœur Géospatial & Cycle de Vie Réel des Signalements](#4-cœur-géospatial--cycle-de-vie-réel-des-signalements)
5. [Extensibilité Mobile : Mode Conduite, Speedomètre & Télémétrie](#5-extensibilité-mobile--mode-conduite-speedomètre--télémétrie)
6. [Temps Réel (WebSockets), Social & Notifications](#6-temps-réel-websockets-social--notifications)
7. [Organisations Officielles, Routage Intelligent, IA & Public API](#7-organisations-officielles-routage-intelligent-ia--public-api)
8. [Sécurité Production, Sessions Multi-Appareils & RGPD](#8-sécurité-production-sessions-multi-appareils--rgpd)
9. [Évolution Cible du Modèle de Données](#9-évolution-cible-du-modèle-de-données)
10. [Plan d'Implémentation Phasé (Feuille de Route)](#10-plan-dimplémentation-phasé-feuille-de-route)

---

## 1. Audit Critique de l'Existant

### 1.1 Ce qui est déjà construit et opérationnel

L'analyse du code actuel sur la branche `feature/resolve-map` (et l'historique de `dev`) montre un socle propre et bien structuré :

| Domaine | État actuel dans `dona-api` | Maturité |
| :--- | :--- | :--- |
| **Socle Technique** | NestJS 11, TypeScript strict, Prisma 7 (`@prisma/adapter-pg`), validation Joi des variables d'environnement, Swagger (`/swagger` & `/swagger/json`). | Solide |
| **Qualité & CI** | ESLint 9, Prettier, Husky + Commitlint, GitHub Actions CI, 5 suites de tests E2E (45 tests passants en mode séquentiel). | Solide |
| **Authentification** | Inscription/Connexion locale (`bcrypt`), Google OAuth 2.0, vérification d'email et réinitialisation de mot de passe par JWT à usage unique (`UsedToken` / `jti`), décorateur `@Auth()` avec mode public optionnellement authentifié. | Fonctionnel (à durcir) |
| **Compte & Stockage** | Lecture/modification du profil, changement de mot de passe, suppression de compte, upload et nettoyage d'avatar sur Supabase Storage compatible S3 (`BucketS3Service`). | Solide |
| **Préférences & Mail** | Module `UserSettings` (`theme`, `language`), `MailerModule` via SMTP (Gmail) avec templates HTML transactionnels. | Fonctionnel |
| **Signalements (`Event`)** | Création transactionnelle (événement + 1re confirmation auteur), confirmation « Encore là » (`POST /events/:id/confirm`), lecture publique/personnalisée, modification/suppression par auteur ou admin, séparation `Controller → Service → Repository → Mapper` et DTOs `request/response`. | Base MVP (incomplet pour le terrain) |

---

### 1.2 Failles techniques, bugs latents et blocages pour un usage réel

Avant d'ajouter de nouvelles fonctionnalités, l'audit du code révèle **9 points critiques** qui bloqueraient ou compromettraient une mise en production réelle :

> [!CAUTION]
> **Failles de sécurité et bugs identifiés dans le code actuel**
> 1. **Fuite du hash de mot de passe sur `POST /auth/verify-email`** : le contrôleur retourne directement l'entité Prisma `User` renvoyée par le service sans passer par `UserMapper.toDto()`, exposant le champ `password` dans la réponse HTTP.
> 2. **Absence de vérification du `purpose` des jetons à usage unique** : `AuthUtil.verifyAndConsumeSpecialToken()` vérifie la signature et consomme le `jti`, mais ne vérifie jamais que `payload.purpose` correspond à l'opération (`VERIFY_EMAIL` vs `RESET_PASSWORD`). Un jeton de vérification d'email pourrait être détourné sur l'endpoint de reset de mot de passe.
> 3. **`AppAuthGuard` non enregistré globalement (`APP_GUARD`)** : le garde n'est exécuté que si le développeur pense à poser `@Auth(...)` sur la route. Toute route où le décorateur est oublié est ouverte par défaut, à l'inverse du principe *Deny by Default*.
> 4. **Session JWT unique longue durée (30 jours) non révocable & token dans l'URL OAuth** : aucun mécanisme de Refresh Token rotatif ni de révocation (impossible d'invalider une session volée sur mobile, et le callback Google OAuth expose `?token=...` dans l'historique navigateur et les en-têtes `Referer`).

> [!WARNING]
> **Goulots d'étranglement fonctionnels et d'échelle**
> 5. **Requête `GET /events` sans filtre spatial ni limite** : `findAllWithDetails()` charge **l'intégralité de la table `events`** en mémoire avec 4 jointures et agrégations. Dès quelques milliers de signalements, le temps de réponse et la consommation data mobile exploseront, et les événements `EXPIRED` continueront d'apparaître sur la carte.
> 6. **Désalignement DTO / Schéma Prisma sur `expiresAt`** : `CreateEventRequest` autorise un champ optionnel `expiresAt`, alors que la table `events` dans `schema.prisma` n'a pas de colonne `expiresAt` (crash Prisma garanti si un client renseigne ce champ).
> 7. **Mauvais chaînage dans `PrismaExceptionFilter`** : lancer une `HttpException` à l'intérieur d'un `ExceptionFilter` NestJS n'est pas intercepté par `HttpExceptionFilter`, ce qui casse le format d'erreur uniforme `HttpExceptionResponse`.
> 8. **Upload photo d'événement inexistant** : l'API attend une URL externe (`imageUrl`) à la création d'un événement, alors qu'un utilisateur mobile prend une photo depuis son appareil photo et doit téléverser un fichier binaire compressé.
> 9. **Cycle de vie métier inachevé** : la table `UserResolveEvent` (« Plus là / Résolu ») n'a aucun endpoint ; aucun mécanisme d'expiration automatique (TTL) n'existe ; la suppression d'un utilisateur détruit ses signalements actifs en cascade (`onDelete: Cascade`) au lieu de les anonymiser ; l'énumération `Language` contient `ES` au lieu de `MG` (Malgache), et aucun test unitaire (`*.spec.ts`) n'est présent dans `src/`.

---

## 2. Vision Architecturale Cible

### 2.1 Pourquoi un « Monolithe Modulaire Hexagonal » plutôt que des Microservices ?

Pour un projet devant tourner gratuitement avec une équipe réduite tout en visant une qualité professionnelle, découper le backend en microservices serait une erreur coûteuse (latence réseau, transactions distribuées, multiplication de la RAM consommée sur les hébergements gratuits).

L'architecture retenue est un **Monolithe Modulaire guidé par le Domaine, structuré autour de Ports & Adapters (Architecture Hexagonale légère) et découplé en interne par un Bus d'Événements (`@nestjs/event-emitter`)** :

- **Découpage vertical strict par domaine métier** : chaque module possède ses propres contrôleurs/gateways (présentation), services (cas d'usage), mappers et repositories (persistance). Aucun module ne requête directement le repository d'un autre module.
- **Découplage par événements de domaine internes** : lorsqu'un signalement est créé, confirmé ou résolu, `EventService` ne dépend ni du WebSocket, ni du module Push Notification, ni du moteur IA, ni du système de réputation. Il publie un événement interne (`event.created`, `event.confirmed`, `event.resolved`) auquel les autres modules réagissent de manière asynchrone et indépendante (respect strict des principes **SRP** et **Open/Closed**).
- **Inversion de dépendance (Ports & Adapters) sur toute brique externe** : le stockage fichier, l'envoi d'emails, le moteur de routage, la lecture des limites de vitesse OSM, la modération IA et le cache sont abstraits derrière des interfaces (*Ports*). On peut ainsi remplacer Gmail SMTP par Brevo, Supabase S3 par Cloudflare R2, ou mocker l'IA en test sans toucher une seule ligne de logique métier.
- **Versionnement d'API (`/api/v1/...`)** : indispensable dès l'arrivée d'une **application mobile**. Contrairement au client Web Next.js, les utilisateurs mobiles ne mettent pas tous à jour leur application le même jour ; versionner les routes garantit la rétrocompatibilité.

### 2.2 Schéma d'Architecture Globale

```mermaid
flowchart TB
    subgraph Clients["Clients Consommateurs"]
        WEB["Web App (Next.js + MapLibre)"]
        MOB["Mobile App (Mode Conduite + Speedomètre)"]
        EXT["Partenaires Externes (Clé API)"]
    end

    subgraph Edge["Couche Réseau & Sécurité (Gratuit)"]
        CF["Cloudflare Free (HTTPS, DNS, Anti-DDoS, WAF)"]
    end

    subgraph Core["Dona API — Monolithe Modulaire NestJS (/api/v1)"]
        direction TB
        GUARDS["Pipeline Global : Helmet → Throttler → APP_GUARD (JWT / ApiKey / RBAC)"]
        REST["Contrôleurs REST (OpenAPI / Swagger)"]
        WS["Gateways WebSocket (Socket.IO — Rooms H3 & Chat)"]

        subgraph Domains["Modules Métier Découplés"]
            AUTH["Auth, Sessions & 2FA"]
            ACCOUNT["Account, Users & Friends"]
            ORG["Organizations & RBAC"]
            EVENTS["Events, Confirmations & Veracity"]
            DRIVE["Drive Context, Speed Limits & Telemetry"]
            SOCIAL["Comments, Chat & Moderation"]
            ROUTE["Hazard-Aware Routing"]
            NOTIF["Notifications & Geofencing"]
            GDPR["GDPR, Audit & Analytics"]
        end

        BUS["Bus d'Événements Domaine (@nestjs/event-emitter) + Tâches Planifiées"]
        PORTS["Couche Ports (Interfaces d'Infrastructure)"]
    end

    subgraph Infra["Infrastructure & Services Externes (100% Gratuits)"]
        PG[("PostgreSQL + PostGIS (Supabase / Neon)")]
        REDIS[("Redis / Upstash Free (Cache H3, Présence, Télémétrie)")]
        S3[("Stockage S3 (Supabase Storage / Cloudflare R2)")]
        OSM["OpenStreetMap (Overpass Speed Limits + OpenRouteService)"]
        AI["IA Gratuite (Gemini Flash Free / Groq + Fallback Local)"]
        PUSH["Notifications Push (FCM / Expo Push + SMTP)"]
    end

    WEB & MOB & EXT --> CF --> GUARDS
    GUARDS --> REST & WS
    REST & WS --> Domains
    Domains <--> BUS
    Domains --> PORTS
    PORTS --> PG & REDIS & S3 & OSM & AI & PUSH
```

---

## 3. Stack Infrastructure & Services 100 % Gratuits

Chaque composant externe choisi respecte deux critères : **coût 0 €** (offre gratuite pérenne ou auto-hébergeable en Docker) et **aucun enfermement propriétaire** grâce aux *Ports*.

| Besoin Architectural | Solution Gratuite Recommandée | Alternative Auto-Hébergée / Fallback | Justification Architecturale |
| :--- | :--- | :--- | :--- |
| **Base de données & Géospatial** | **Supabase PostgreSQL** ou **Neon.tech** (Free Tier) | Image Docker `postgis/postgis:16-3.4-alpine` | Inclut gratuitement l'extension **PostGIS** indispensable pour les recherches par rayon, bounding box et proximité d'itinéraire en quelques millisecondes. |
| **Indexation Spatiale & Clustering** | **Uber H3 (`h3-js`)** (Librairie in-process) | Geohash natif PostGIS | Découpe le monde en hexagones hiérarchiques : idéal pour les rooms WebSocket par zone, le cache des limites de vitesse et le clustering carte. |
| **Cache, Présence & Télémétrie** | **Upstash Redis** (Free : 500k commandes/mois) | Conteneur `redis:7-alpine` dans Docker Compose | Stocke en mémoire vive (avec TTL court) la télémétrie mobile, les limites de vitesse OSM mises en cache, le statut en ligne et le rate-limiting. |
| **Stockage Photos & Exports** | **Cloudflare R2** (10 Go/mois gratuits, **0 € d'egress**) ou **Supabase Storage** (1 Go) | **MinIO** en Docker local + compression **`sharp`** | Compatible à 100 % avec le `BucketS3Service` existant. L'ajout de `sharp` convertit chaque photo en WebP redimensionné (~150 Ko au lieu de 4 Mo). |
| **Fond de Carte Web & Mobile** | **MapLibre GL JS / MapLibre Native** + **OpenFreeMap** | Tuiles vectorielles **Protomaps (PMTiles)** | 100 % gratuit, sans clé API ni quota, rendu vectoriel 60 FPS avec rotation fluide de la caméra selon la boussole du véhicule en mode conduite. |
| **Limites de Vitesse (`maxspeed`)** | **OpenStreetMap via Overpass API** (avec cache H3 Redis/DB) | Extraction locale OSM `.osm.pbf` du pays (ex: Geofabrik Madagascar ~40 Mo !) | Un extrait Geofabrik de tout un pays comme Madagascar pèse moins de 50 Mo : on peut pré-importer ou mettre en cache toutes les routes et leurs `maxspeed` gratuitement sans limite de requêtes. |
| **Calcul d'Itinéraire Intelligent** | **OpenRouteService (ORS Free : 2 000 req/jour)** | **OSRM** ou **Valhalla** en conteneur Docker | ORS supporte nativement le paramètre `avoid_polygons` : on lui transmet les zones d'accidents confirmés pour recalculer un trajet sûr sans écrire notre propre graphe routier. |
| **Geocoding Inverse (Adresse)** | **Photon (Komoot)** ou **Nominatim OSM** (caché par H3) | Base adresse OSM locale | Convertit gratuitement un point GPS en nom de rue lors d'un signalement « 1-Tap » en conduisant. |
| **IA Vision & Modération Texte** | **Google Gemini 2.5 Flash / Flash-Lite (Free Tier)** & **Groq Free Tier** | Filtre lexical/heuristique local (FR / EN / MG) | Vérifie gratuitement la cohérence photo ↔ catégorie en tâche de fond ; le fallback local garantit que le chat et les signalements ne tombent jamais en panne si le quota gratuit est atteint. |
| **Notifications Push Mobile/Web** | **Firebase Cloud Messaging (FCM)** / **Expo Push** + **Web Push VAPID** | WebSocket in-app temps réel | Totalement gratuit et illimité sur Android, iOS et navigateurs Web. |
| **Emails Transactionnels** | **Brevo Free** (300 mails/jour) ou **Resend Free** / **Gmail SMTP** | **Mailpit** en développement Docker | Fiabilise la délivrabilité par rapport à un compte Gmail personnel tout en restant gratuit. |
| **Monitoring & Crash Reporting** | **Prometheus + Grafana** (Docker) + **Sentry Free Developer** | Endpoint `/health` (`@nestjs/terminus`) + logs `nestjs-pino` | Couvre à la fois les exigences DevOps (métriques temps réel, connexions WS, latence) et la remontée d'erreurs en production. |
| **Hébergement Cloud Gratuit** | **Oracle Cloud Always Free** (VM ARM 4 vCPU / 24 Go RAM à vie) | **Koyeb Free** / **Render Free** + **Vercel** (Frontend) | Permet de faire tourner l'intégralité du `docker-compose` (API + Redis + Prometheus/Grafana) gratuitement 24h/24 sans mise en veille. |

---

## 4. Cœur Géospatial & Cycle de Vie Réel des Signalements

Pour que des conducteurs réels fassent confiance à Dona, la carte ne doit jamais afficher un accident disparu depuis trois jours ni télécharger des mégaoctets de JSON inutiles.

### 4.1 Remplacement du `findMany()` global par PostGIS + Grille H3

1. **Colonne géographique native PostGIS** : ajouter une colonne géométrique indexée (`GiST`) synchronisée avec `latitude` et `longitude` sur la table `events`, ainsi qu'un champ `h3Index` (résolution 8, hexagone d'environ 460 m de rayon).
2. **Trois modes de lecture optimisés sur `GET /api/v1/events`** :
   - **Par Viewport Carte (`bbox = minLng,minLat,maxLng,maxLat`)** : utilisé quand l'utilisateur déplace la carte. Retourne uniquement les événements `ACTIVE` ou `RESOLVING` présents dans le rectangle affiché.
   - **Par Rayon (`lat`, `lng`, `radiusMeters`)** : utilisé par le mobile autour de la position du conducteur (`ST_DWithin`), trié par distance croissante.
   - **Clustering Serveur à faible zoom (`zoom < 12`)** : lorsque l'utilisateur dézoome à l'échelle d'une ville ou d'un pays, l'API regroupe les événements par cellule parente H3 (résolution 5 ou 6) et renvoie des compteurs agrégés (`{ h3Cell, count, maxSeverity, center }`) au lieu de milliers de marqueurs individuels.

### 4.2 Cycle de Vie Automatisé & Algorithme de Véracité Multicritère

Un signalement routier est par nature **périssable**. Chaque catégorie d'événement (`EventCategory`) doit porter en base sa propre configuration métier :
- `defaultTtlMinutes` (durée de vie initiale : ex. Police = 45 min, Embouteillage = 60 min, Accident = 120 min, Danger/Nid-de-poule = 72 h, Route barrée = 7 jours).
- `extensionMinutesOnConfirm` (prolongation de `expiresAt` à chaque confirmation « Encore là », plafonnée à un maximum).
- `alertRadiusMeters` (distance d'alerte anticipée par défaut).

**Formule cible du `veracityScore` (0 à 100)** recalculée et persistée sur l'événement à chaque interaction :
- **Score initial** à la création : dépend de la réputation de l'auteur (entre 30 et 50 points) + bonus photo vérifiée par l'IA Vision (+15 points si `MATCH`, -20 points si `MISMATCH`).
- **Confirmations « Encore là » (`POST /api/v1/events/:id/confirm`)** : augmente le score de manière logarithmique, avec un **poids fort** si l'utilisateur est physiquement proche de l'événement (*Proof-of-Presence* < 300 m) et un poids réduit s'il confirme à distance, + prolongation de `expiresAt`.
- **Signalements « Plus là / Résolu » (`POST /api/v1/events/:id/resolve`)** : exploite enfin la table `UserResolveEvent` ! Chaque vote de résolution réduit le score. Dès que les résolutions récentes (sur les 20 dernières minutes) dépassent un seuil, l'événement passe en statut `RESOLVING`, puis `EXPIRED` automatiquement.
- **Validation Officielle d'Organisation** : verrouille `isOfficialValidated = true` et porte immédiatement le `veracityScore` à `100` jusqu'à levée par l'organisation ou expiration longue.
- **Décroissance temporelle (Job planifié `@nestjs/schedule` toutes les 2 minutes)** : passe automatiquement en `EXPIRED` les événements dont `expiresAt < now()`, purge les jetons `UsedToken` expirés, et diffuse `event.expired` en WebSocket aux cellules H3 concernées pour nettoyer les cartes en direct.

### 4.3 Pipeline Photo Caméra & Résilience Hors-Ligne

- **Upload Photo Direct** : remplacer la simple saisie d'URL par un endpoint dédié (ou multipart à la création) qui valide le type MIME réel (magic bytes), redimensionne l'image à max `1280px` de large, supprime les métadonnées EXIF GPS privées tout en vérifiant optionnellement la cohérence de prise de vue, compresse en **WebP** via `sharp`, et stocke sur S3 dans `events/{yyyy-mm}/{uuid}.webp`.
- **Signalement Rapide « 1-Tap » & Mode Hors-Ligne** :
  - Rendre `title`, `description` et `address` **optionnels** à la création depuis le mobile en conduite : si absents, le backend génère un titre par défaut depuis la catégorie et résout l'adresse de façon asynchrone par Reverse Geocoding (Nominatim/Photon).
  - Accepter un champ `capturedAt` (horodatage réel de la capture hors-ligne, borné à max 30 minutes dans le passé) et un en-tête `Idempotency-Key` (caché 24 h dans Redis) pour éviter tout doublon lorsque le téléphone retrouve la 4G et rejoue sa file d'attente.

---

## 5. Extensibilité Mobile : Mode Conduite, Speedomètre & Télémétrie

L'ajout futur d'une application mobile équipée d'un **compteur de vitesse (speedomètre)** et d'un **mode conduite mains-libres** ne doit pas obliger à réécrire l'API. Il faut dès maintenant poser les bonnes fondations architecturales.

### 5.1 Règle d'Or : Répartition des Responsabilités Mobile vs Backend

> [!IMPORTANT]
> **Le calcul de la vitesse instantanée affichée à l'écran est 100 % local au téléphone.**  
> Le capteur GNSS (GPS/Galileo) couplé à l'accéléromètre du smartphone fournit la vitesse instantanée (`speed` en `m/s` converti en `km/h`) et le cap (`heading` de `0°` à `360°`) à 1–10 Hz avec zéro latence réseau et une disponibilité totale hors connexion (tunnels, zones blanches). **L'API ne doit jamais être appelée à chaque seconde pour afficher le compteur.**

En revanche, **un speedomètre seul n'a que peu de valeur sans intelligence routière**. C'est le backend `dona-api` qui transforme un simple afficheur GPS en **assistant de conduite intelligent** grâce à 4 services dédiés regroupés dans un nouveau module `DriveModule` (`/api/v1/drive/...`) :

1. **Contexte de Limite de Vitesse Légale (`maxspeed`)** pour détecter et afficher les dépassements de vitesse.
2. **Cône d'Alerte Directionnel Dynamique** adapté à la vitesse et au sens de circulation du véhicule.
3. **Collecte de Télémétrie Anonymisée (Floating Car Data)** pour détecter les embouteillages sans action manuelle et fiabiliser les signalements.
4. **Validation par Preuve de Présence & Auto-Résolution Passive**.

### 5.2 Système de Limites de Vitesse par Cellules H3 ("Drive Context Tile")

Plutôt que d'interroger le serveur à chaque rue franchie, l'application mobile télécharge un **Pack de Contexte Routier (`GET /api/v1/drive/context?lat=...&lng=...&heading=...`)** dès que le conducteur entre dans une nouvelle zone (ex. tous les 2 à 3 km, couvrant la cellule H3 courante et son anneau voisin `gridDisk(h3, 1)`).

Ce pack léger (mis en cache dans Redis pendant 1 heure pour les routes, et enrichi des événements temps réel) contient :
- **Les tronçons routiers principaux de la zone** extraits d'OpenStreetMap (polylignes simplifiées + nom de voie + `maxspeed` en `km/h` + type de voie `highway`).
- **Moteur de règles de fallback national** : dans de nombreux pays (dont Madagascar ou certaines zones périurbaines), tous les segments OSM n'ont pas le tag `maxspeed` renseigné. Le backend applique automatiquement une table de règles par pays/type de voie (`residential` → `50 km/h`, `trunk`/`primary` hors agglomération → `80` ou `90 km/h`, `living_street` → `20 km/h`) avec un indicateur `speedLimitSource: 'OSM_EXPLICIT' | 'INFERRED_ROAD_CLASS' | 'COMMUNITY_OVERRIDE'`.
- **Les événements actifs et zones de vigilance** présents dans la cellule et les cellules voisines.

**Avantage majeur** : le téléphone compare localement, 5 fois par seconde, sa position GPS et sa vitesse au tronçon routier en mémoire. Dès que le conducteur dépasse la limite (ex. `58 km/h` pour `50 km/h`, selon une tolérance configurable dans `UserSettings`), le speedomètre passe au rouge et émet un bip sonore **instantanément, sans aucune latence réseau**.

### 5.3 Géométrie Directionnelle des Événements (`heading` & Cône d'Alerte)

Aujourd'hui, un événement n'a qu'une `latitude` et une `longitude`. Pour un conducteur en mouvement, cela génère de fausses alertes (ex. accident sur la voie en sens inverse d'une route séparée, ou dans une rue perpendiculaire déjà dépassée).

**Modifications nécessaires sur le modèle `Event` et les DTOs** :
- Ajouter `heading` (`Float?`, angle `0–360°` indiquant le sens de circulation concerné lors du signalement mobile) et `isBidirectional` (`Boolean`, `true` par défaut pour un signalement fait à pied/sur carte, `false` si signalé en roulant sur une voie à sens séparé).
- **Calcul de distance d'alerte dynamique indexé sur la vitesse** : le mobile et le service de geofencing utilisent un temps d'anticipation (ex. **25 secondes avant impact**) plutôt qu'une distance fixe :
  - À `30 km/h` (ville) → alerte déclenchée à ~`210 mètres` en amont.
  - À `90 km/h` (route nationale) → alerte déclenchée à ~`625 mètres` en amont.
  - Uniquement si l'événement se situe **devant** le véhicule (écart angulaire entre le vecteur conducteur→événement et le `heading` du véhicule inférieur à `±45°`).

### 5.4 Ingestion de Télémétrie Éphémère (Floating Car Data)

En mode conduite, le client mobile transmet via WebSocket (`drive:telemetry`) — ou en fallback HTTP batch `POST /api/v1/drive/telemetry` — un lot compressé **toutes les 15 secondes** :
- Champs du point télémétrique : `sessionId` (UUID éphémère rotatif non lié publiquement au profil), `lat`, `lng`, `speedKmh`, `heading`, `gpsAccuracyMeters`, `recordedAt`.
- **Filtrage de qualité côté serveur** : tout point avec `gpsAccuracyMeters > 35` ou vitesse aberrante (`> 220 km/h` ou saut GPS irréaliste) est écarté.
- **Exploitation métier immédiate dans Redis (sans alourdir PostgreSQL)** :
  1. **Vitesse moyenne en direct par segment / cellule H3 + direction** : permet d'afficher une couche trafic fluide/orange/rouge sur la carte et d'alimenter automatiquement des alertes de ralentissement si la vitesse médiane chute sous 30 % de la limite légale avec au moins 3 conducteurs distincts.
  2. **Auto-résolution passive** : si une « Route barrée » est active mais que plusieurs véhicules franchissent la zone à vitesse normale, le système incrémente un compteur de passage fluide et bascule l'événement en `RESOLVING`.
  3. **Jeton de Preuve de Présence** : Redis garde en mémoire pendant 10 minutes les 5 dernières cellules H3 traversées par l'utilisateur authentifié (clé avec TTL court `10 min`, aucune historisation permanente). Lorsqu'il clique sur « Encore là » ou « Plus là », `EventService` vérifie cette présence pour pondérer fortement son vote et sa récompense de réputation.

### 5.5 Diagramme de Séquence — Mode Conduite & Speedomètre Mobile

```mermaid
sequenceDiagram
    autonumber
    participant GPS as Capteur GPS Mobile
    participant App as App Mobile (Speedomètre)
    participant API as Dona API (/v1/drive & WS)
    participant Cache as Redis (Cache H3 & Trafic)
    participant OSM as PostGIS / Overpass OSM

    GPS->>App: Position, Vitesse (62 km/h), Cap (140°) [10 Hz]
    App->>App: Affichage immédiat 62 km/h (0 ms réseau)
    
    Note over App,API: Entrée dans une nouvelle cellule H3 (tous les ~2-3 km)
    App->>API: GET /api/v1/drive/context?h3=87a9...&heading=140
    API->>Cache: Lecture pack routier H3 + voisins
    alt Cache Miss sur les limites de vitesse
        API->>OSM: Récupération segments & maxspeed + événements PostGIS
        OSM-->>API: Tronçons (maxspeed=50 km/h) + Events actifs
        API->>Cache: Mise en cache H3 (TTL 1h routes / temps réel events)
    end
    API-->>App: Pack local (Segments maxspeed=50 + Dangers en amont)

    App->>App: Map-matching local : 62 km/h > 50 km/h → Alerte Survitesse !
    App->>App: Cône avant (25s) : Accident à 350m sur cap 145° → Alerte Vocale !

    loop Toutes les 15 secondes en conduite
        App--)API: WS drive:telemetry (batch 3 points : lat, lng, speedKmh, heading)
        API->>Cache: Agrégation vitesse médiane H3 + Preuve de présence (TTL 10m)
    end

    App->>API: POST /api/v1/events/:id/confirm (Bouton 1-Tap "Encore là")
    API->>Cache: Vérifie Preuve de Présence dans cellule H3
    API-->>App: Véracité boostée (+poids fort) + Réputation auteur créditée
```

---

## 6. Temps Réel (WebSockets), Social & Notifications

### 6.1 Architecture Socket.IO Découpée par Rooms Géographiques H3

Une erreur classique consiste à diffuser chaque nouveau signalement ou réaction en *broadcast global* à tous les clients connectés. Pour être scalable :

- **Authentification WebSocket au Handshake** : middleware Socket.IO vérifiant le Bearer JWT à la connexion (avec support du mode *Guest lecture seule* pour la carte publique, et mode *Authentifié* requis pour publier dans le chat ou envoyer de la télémétrie).
- **Deux types de Rooms distinctes** :
  1. **Rooms Carte Géographiques (`cell:{h3Index_res6}`)** : le client Web ou Mobile envoie `map:subscribe-cells` avec la liste des 7 à 15 hexagones H3 visibles à l'écran (ou autour du véhicule). Lorsqu'un événement est créé, confirmé, résolu ou expiré, le serveur ne notifie **que** la room `cell:{h3Index}` correspondante.
  2. **Rooms Salon d'Événement (`event:{eventId}`)** : rejointe uniquement quand un utilisateur ouvre la fiche détaillée et le chat en direct d'un signalement précis (`chat:join`, `chat:leave`, `chat:message`, `chat:typing`).
  3. **Room Utilisateur Privée (`user:{userId}`)** : dédiée aux notifications personnelles en direct (demande d'ami, validation officielle de son signalement, alerte de modération).

### 6.2 Discussions, Commentaires, Amis & Blocage

- **Distinction claire entre Commentaires et Chat Live** :
  - **Commentaires (`EventComment`)** : messages structurés et durables attachés à la fiche de l'événement (ex. « La voie de droite vient d'être dégagée par la dépanneuse »), exposés en REST paginé par curseur (`GET /api/v1/events/:id/comments`).
  - **Chat Géolocalisé (`ChatMessage`)** : flux conversationnel instantané entre usagers bloqués dans le même embouteillage, persisté avec historique paginé et protégé contre le spam (rate-limit strict : ex. max 5 messages / 10 secondes par utilisateur).
- **Système d'Amis & Blocage (`Friendship` & `BlockedUser`)** :
  - Demandes d'amitié (`PENDING`, `ACCEPTED`), statut en ligne géré dans Redis avec compteur de connexions actives par utilisateur, et partage rapide d'un événement à un ami.
  - **Filtrage de sécurité obligatoire** : les commentaires, messages de chat et demandes d'amitié provenant d'un utilisateur figurant dans `BlockedUser` sont filtrés côté serveur.

### 6.3 Notifications In-App & Push Mobile Économes en Batterie

- **Notifications Sociales & Métier** : persistées en base (`Notification`), poussées en temps réel sur la room `user:{userId}` si l'utilisateur est en ligne, ou envoyées via **FCM / Expo Push** (table `UserDeviceToken`) s'il est en arrière-plan.
- **Geofencing Intelligent sans drainer la batterie** : l'utilisateur mobile peut définir des « Zones surveillées » (ex. Domicile ↔ Travail, rayon 2 km, horaires 07h–09h et 17h–19h) enregistrées en base (`WatchedZone` avec index H3/PostGIS). Lorsqu'un événement `HIGH` ou `CRITICAL` confirmé apparaît dans cette zone pendant le créneau actif, le backend envoie une notification Push ciblée **sans** que le téléphone ait besoin de garder son GPS allumé toute la journée !

---

## 7. Organisations Officielles, Routage Intelligent, IA & Public API

### 7.1 Comptes Organisations Officielles & RBAC à Deux Niveaux

Pour dépasser le stade du projet étudiant et offrir une vraie crédibilité civique (Mairie, Police de la route, Pompiers, Ministères, Sociétés de bus) :
- **Rôles Globaux (`UserRole`)** : faire évoluer l'énumération actuelle `USER | ADMIN` vers `USER | MODERATOR | ADMIN`, et corriger `RolesGuard` pour lire les métadonnées à la fois sur la méthode **et** sur la classe (`getAllAndOverride`).
- **Organisations Vérifiées (`Organization` & `OrganizationMember`)** :
  - Une organisation possède un badge `isVerified` accordé uniquement par un `ADMIN` plateforme, un type (`MUNICIPALITY`, `POLICE`, `EMERGENCY`, `TRANSPORT_OPERATOR`) et une zone géographique de compétence optionnelle.
  - Rôles internes (`ORG_ADMIN`, `ORG_OPERATOR`, `ORG_MEMBER`) protégés par un `OrgRoleGuard`.
  - **Actions officielles** : valider officiellement un signalement citoyen (`veracityScore = 100`, badge officiel affiché sur la carte et le speedomètre), publier un événement officiel planifié (ex. fermeture de route pour travaux de telle date à telle date avec `startsAt` et `expiresAt`), ou clôturer officiellement un incident résolu.

### 7.2 Routage Intelligent « Hazard-Aware » (Évitement des Zones à Risque)

- **Endpoint `POST /api/v1/routing/recommend`** : reçoit `{ origin, destination, profile: 'driving-car' | 'cycling-regular' | 'foot-walking', avoidSeverityMin: 'HIGH' }`.
- **Algorithme en 4 étapes (100 % gratuit)** :
  1. Calcul de l'itinéraire nominal via `RoutingEnginePort` (**OpenRouteService** ou **OSRM**).
  2. Requête spatiale PostGIS `ST_DWithin` le long de la polyligne de l'itinéraire (corridor de 100 mètres) pour détecter tous les événements actifs ayant `veracityScore >= 60` et `severity >= HIGH` (ou catégorie `closure`).
  3. Si des dangers critiques intersectent le trajet, génération automatique de petits polygones octogonaux d'exclusion (rayon 80–150 m autour de chaque incident via `@turf/buffer` en mémoire) et appel d'OpenRouteService avec `options.avoid_polygons`.
  4. Retour au client des **deux options comparées** : l'itinéraire standard (avec la liste précise des dangers rencontrés et le score de risque) et l'itinéraire sécurisé recommandé (avec l'écart de temps/distance).

### 7.3 Intégration IA Résiliente (Asynchrone & Tolérante aux Pannes)

> [!TIP]
> **Ne jamais bloquer une requête HTTP utilisateur sur un appel LLM externe.**
> - **Modération de Texte (`AiModerationPort`)** :
>   - *Niveau 1 synchrone (< 2 ms)* : filtre lexical local multilingue (FR, EN, MG) + anti-flood/liens suspects qui bloque instantanément les abus flagrants.
>   - *Niveau 2 asynchrone (événement interne)* : analyse contextuelle via **Groq / Gemini Flash-Lite (Free Tier)**. Si le score de toxicité est élevé, le contenu passe automatiquement en `FLAGGED` ou `REMOVED` et alimente la file de modération (`GET /api/v1/admin/moderation/queue`) tout en notifiant le modérateur.
> - **Vérification Photo (`AiVisionPort`)** : déclenchée en arrière-plan dès l'upload d'une image d'événement via **Gemini 2.5 Flash**. Met à jour `aiImageVerdict` (`MATCH`, `MISMATCH`, `UNCERTAIN`), ajuste le `veracityScore` et pousse la mise à jour en WebSocket. En cas de timeout ou de dépassement du quota gratuit journalier, le verdict reste `UNCERTAIN` sans impacter l'utilisateur.

### 7.4 Public API Sécurisée pour Partenaires Externes

- Exposition d'un espace dédié `/api/v1/public/...` permettant à des écrans d'information urbains, des médias locaux ou des chercheurs d'interroger les événements confirmés et les statistiques agrégées.
- **Gestion propre des clés API (`ApiKey` en base)** : contrairement à une variable `.env` unique partagée, chaque partenaire obtient une clé préfixée (`dona_pub_...`) dont **seul le hash SHA-256** est stocké en base, avec un quota dédié via `@nestjs/throttler`, une date d'expiration et la possibilité de la révoquer en un clic.

---

## 8. Sécurité Production, Sessions Multi-Appareils & RGPD

### 8.1 Refonte de la Gestion des Sessions (Indispensable pour le Mobile)

Un utilisateur réel sera connecté simultanément sur son navigateur Web et sur l'application mobile de son téléphone :
- **Access Token JWT court (`15 minutes`)** : léger, vérifié sans requête DB par `AppAuthGuard` (enregistré globalement via `APP_GUARD`).
- **Refresh Token long (`30 jours`) rotatif par appareil (`UserSession` en base)** : stocké sous forme hachée avec métadonnées d'appareil (`deviceName`, `platform: WEB | ANDROID | IOS`, `lastActiveAt`). À chaque renouvellement (`POST /api/v1/auth/refresh`), l'ancien refresh token est remplacé (détection automatique de vol de jeton en cas de réutilisation !). L'utilisateur peut lister ses appareils actifs et révoquer une session à distance (`POST /api/v1/auth/logout`, `POST /api/v1/auth/logout-all`).
- **Sécurisation du Callback OAuth** : au lieu de rediriger avec `?token=<jwt>` dans l'URL, le backend redirige avec un **code d'autorisation éphémère à usage unique (valable 60 secondes)** que le client Web ou Mobile (via Deep Link `dona://auth/callback`) échange en `POST` contre le couple Access + Refresh Token. Support étendu facilement à **GitHub** et **42 Intra** via une table `UserOAuthAccount` dédiée (remplaçant le booléen rigide `isOAuthGoogleProvider`).
- **Authentification à Deux Facteurs (2FA TOTP)** : génération de secret TOTP (`otplib` + QR Code), codes de secours à usage unique hachés, et étape intermédiaire `2fa_required` lors du login avec jeton temporaire restreint (`purpose = TWO_FACTOR_CHALLENGE`).

### 8.2 Durcissement Immédiat (Hardening)

- Activation de **`helmet`** en tête du middleware Express et configuration **CORS stricte** basée sur une liste blanche d'origines (`UI_URL`, schémas mobiles) au lieu de `origin: '*'`.
- Activation globale de **`@nestjs/throttler`** avec profils différenciés : strict sur `/auth/login`, `/auth/signup`, `/auth/reset-password-request` (anti brute-force), modéré sur les mutations (`POST /events`, `POST /comments`), souple sur la lecture carte (`GET /events`).
- **Journal d'Audit (`AuditLog`)** via un intercepteur dédié sur toutes les actions sensibles (changement de rôle, validation organisation, modération, suppression/export RGPD, révocation de clé API).

### 8.3 Conformité RGPD Adaptée à la Cartographie Collaborative

- **Droit à l'oubli par Anonymisation (et non destruction des alertes de sécurité)** : lorsqu'un utilisateur supprime son compte (`DELETE /api/v1/account`), ses données personnelles (email, nom, pseudo, avatar S3, sessions, appareils, paramètres, comptes OAuth) sont définitivement purgées, mais ses signalements routiers actifs ou historiques utiles aux statistiques de sécurité routière sont rattachés à un profil système neutre `[Utilisateur supprimé]` (`userId = null` avec `onDelete: SetNull`) au lieu d'un `onDelete: Cascade` qui ferait disparaître un accident réel de la carte en plein trafic.
- **Portabilité des données** : génération asynchrone d'une archive JSON complète du profil, de ses contributions et de ses préférences, déposée temporairement dans un bucket privé S3 avec lien signé valable 24 h.
- **Privacy-by-Design sur le GPS** : aucune table SQL ne stocke l'historique des positions GPS d'un conducteur en mode speedomètre. La télémétrie en Redis expire automatiquement au bout de quelques minutes.

---

## 9. Évolution Cible du Modèle de Données

Le diagramme ci-dessous synthétise le schéma relationnel cible consolidé (intégrant les modèles existants corrigés et les nouvelles entités nécessaires au mobile, au temps réel, aux organisations et à la conformité).

```mermaid
erDiagram
    User ||--o| UserSettings : "possède"
    User ||--o{ UserSession : "sessions multi-appareils"
    User ||--o{ UserOAuthAccount : "lie providers OAuth"
    User ||--o{ UserDeviceToken : "reçoit push mobile/web"
    User ||--o{ WatchedZone : "surveille geofencing"
    User ||--o{ OrganizationMember : "appartient à"
    Organization ||--o{ OrganizationMember : "regroupe"
    Organization ||--o{ Event : "valide officiellement"

    User |o--o{ Event : "signale (SetNull si supprimé)"
    EventCategory ||--o{ Event : "catégorise (+ TTL & rayon)"
    Event ||--o{ UserConfirmEvent : "confirmations Encore là"
    Event ||--o{ UserResolveEvent : "votes Plus là / Résolu"
    Event ||--o{ EventComment : "commentaires"
    Event ||--o{ ChatMessage : "salon chat live"

    User ||--o{ Friendship : "réseau social"
    User ||--o{ BlockedUser : "bloque"
    User ||--o{ Notification : "reçoit"
    User ||--o{ DataExportRequest : "export RGPD"
    User |o--o{ AuditLog : "trace sécurité"
    User ||--o{ ApiKey : "clés Public API"

    User {
        string id PK
        string email UK
        string pseudo UK
        string name
        string password
        enum role "USER | MODERATOR | ADMIN"
        int reputationScore
        boolean twoFaEnabled
        string twoFaSecretEncrypted
        datetime deletedAt
    }

    EventCategory {
        string id PK
        string value UK
        int defaultTtlMinutes
        int confirmExtensionMinutes
        int alertRadiusMeters
    }

    Event {
        string id PK
        string userId FK "nullable (RGPD)"
        string eventCategoryId FK
        string validatedByOrgId FK "nullable"
        enum severity "LOW | MEDIUM | HIGH | CRITICAL"
        enum status "ACTIVE | RESOLVING | EXPIRED"
        float latitude
        float longitude
        geography geom "PostGIS Point(4326) GiST"
        string h3Index "Hexagone H3 res 8"
        float heading "0-360 deg (nullable)"
        boolean isBidirectional
        int veracityScore "0-100 persisté"
        enum aiImageVerdict "MATCH | MISMATCH | UNCERTAIN"
        enum moderationStatus "PENDING | APPROVED | FLAGGED | REMOVED"
        datetime startsAt
        datetime expiresAt
    }

    RoadSpeedCache {
        string h3Index PK
        jsonb segmentsGeoJson "Tronçons OSM + maxspeed"
        datetime fetchedAt
        datetime expiresAt
    }
```

---

## 10. Plan d'Implémentation Phasé (Feuille de Route)

Le développement est découpé en **6 jalons séquentiels (M1 à M6)**. Chaque jalon livre un incrément cohérent, testable de bout en bout, sans jamais casser l'existant.

---

### Jalon 1 (M1) — Hardening, Correctifs de Sécurité & Dette Technique
> **Priorité : IMMÉDIATE (Prérequis avant toute nouvelle fonctionnalité)**

1. **Correction des bugs de sécurité et d'erreurs identifiés à l'audit** :
   - Mapper systématiquement la sortie de `POST /auth/verify-email` via `UserMapper.toDto()`.
   - Imposer un paramètre obligatoire `expectedPurpose: SpecialTokenPurpose` dans `AuthUtil.verifyAndConsumeSpecialToken()` pour cloisonner strictement la vérification d'email, le reset de mot de passe et le futur challenge 2FA.
   - Enregistrer `AppAuthGuard` comme `APP_GUARD` global dans `AppModule`, marquer explicitement les routes publiques d'authentification (`@Auth(AuthType.PUBLIC)` ou `ANONYMOUS`), et corriger `RolesGuard` pour supporter les décorateurs posés au niveau contrôleur comme au niveau méthode.
   - Refactorer `PrismaExceptionFilter` pour qu'il formate et renvoie directement la réponse HTTP standardisée `HttpExceptionResponse` (au lieu de relancer une exception non formatée).
2. **Durcissement HTTP & Versionnement** :
   - Activer le préfixe global `/api/v1` (tout en conservant `/swagger` accessible).
   - Installer et configurer `helmet`, restreindre `CORS` aux origines configurées, et activer `@nestjs/throttler` globalement.
3. **Refonte des Sessions & Alignement des Paramètres** :
   - Mettre en place le couple Access Token court (`15m`) + Refresh Token rotatif (`UserSession` multi-appareils) + endpoints `POST /auth/refresh`, `POST /auth/logout`, `POST /auth/logout-all`.
   - Sécuriser l'échange de code temporaire OAuth (suppression du JWT dans l'URL) et généraliser la liaison OAuth (`UserOAuthAccount`) pour préparer GitHub et 42 Intra + ajout de la **2FA TOTP**.
   - Remplacer `ES` par `MG` (Malgache) dans `Language` si confirmé avec le frontend, et introduire le bus interne `@nestjs/event-emitter` + `@nestjs/schedule`.
   - Ajouter les premiers tests unitaires (`*.spec.ts`) sur `AuthService`, `AuthUtil` et `EventMapper`.

**Critère de validation M1** : 0 fuite de champ sensible, `APP_GUARD` actif en *Deny by Default*, sessions révocables fonctionnelles sur Web et futur Mobile, CI 100 % verte.

---

### Jalon 2 (M2) — Moteur Géospatial (PostGIS + H3) & Cycle de Vie Complet des Événements
> **Priorité : CRITIQUE (Rend la carte réellement utilisable en production)**

1. **Activation de PostGIS & Indexation H3** :
   - Activer `CREATE EXTENSION IF NOT EXISTS postgis;` dans une migration Prisma, ajouter la géométrie indexée `GiST`, le champ `h3Index`, `expiresAt`, `startsAt`, `heading`, `isBidirectional` et `veracityScore` persisté sur `Event`.
   - Enrichir `EventCategory` avec `defaultTtlMinutes`, `confirmExtensionMinutes`, `alertRadiusMeters` et exposer `GET /api/v1/events/categories`.
2. **Requêtage Spatial Performant** :
   - Faire évoluer `GET /api/v1/events` avec validation de paramètres de requête : filtrage par `bbox` (écran carte) ou `lat/lng/radius`, filtrage par `status` (`ACTIVE`, `RESOLVING` par défaut), `categories`, `minSeverity`, `minVeracity`, et mode clusters H3 à faible zoom.
3. **Cycle de Vie Métier Complet & Upload Photo** :
   - Implémenter `POST /api/v1/events/:id/resolve` (« Plus là / Résolu » sur `UserResolveEvent`) et `DELETE /api/v1/events/:id/confirm` (annulation d'une erreur de clic).
   - Implémenter le service de calcul du `veracityScore` multicritère + mise à jour de `reputationScore` sur `User`.
   - Créer le cron job d'expiration automatique des événements (`expiresAt < now()`) et de nettoyage de `UsedToken`.
   - Ajouter l'upload photo d'événement compressé en WebP (`sharp` → `BucketS3Service`) + support de l'en-tête `Idempotency-Key` et de `capturedAt` pour le signalement hors-ligne.

**Critère de validation M2** : `GET /api/v1/events` répond en `< 30 ms` sur une base de 10 000 événements simulés ; les événements expirés ou résolus disparaissent automatiquement de la carte ; upload photo réel depuis mobile/navigateur fonctionnel.

---

### Jalon 3 (M3) — Temps Réel (WebSockets H3), Chat Géolocalisé, Social & Notifications
> **Priorité : HAUTE (Interactions communautaires en direct)**

1. **Infrastructure WebSocket (`RealtimeModule`)** :
   - Mettre en place Socket.IO avec authentification JWT au handshake, gestion de présence en ligne dans Redis, et abonnement dynamique aux rooms géographiques H3 (`map:subscribe-cells`).
   - Connecter le bus d'événements interne pour diffuser en temps réel `event:created`, `event:updated`, `event:confirmed`, `event:resolved`, `event:expired` uniquement aux utilisateurs regardant la zone concernée.
2. **Commentaires & Salon de Chat par Événement** :
   - Créer `CommentsModule` (REST paginé par curseur + notification WS) et `ChatModule` (rooms `event:{id}`, indicateur `typing`, historique paginé, anti-flood).
3. **Graphe Social & Notifications** :
   - Créer `FriendsModule` (demandes d'amitié, liste d'amis avec statut en ligne, blocage `BlockedUser` filtrant automatiquement chat et commentaires).
   - Créer `NotificationsModule` (centre de notifications in-app REST + push WS `user:{id}` + enregistrement des tokens appareils `UserDeviceToken` pour FCM / Expo Push + zones surveillées `WatchedZone` de geofencing).

**Critère de validation M3** : Deux utilisateurs sur la même zone voient apparaître les signalements, confirmations et messages de chat instantanément sans rafraîchir ; un utilisateur hors zone ne reçoit aucun trafic WebSocket parasite.

---

### Jalon 4 (M4) — Extension Mobile : Mode Conduite, Speedomètre & Télémétrie
> **Priorité : HAUTE (Prépare l'arrivée de l'application mobile)**

1. **Module `DriveModule` (`/api/v1/drive`) & Cache des Limites de Vitesse** :
   - Créer le `SpeedLimitProviderPort` connecté à **Overpass API (OpenStreetMap)** avec table/cache `RoadSpeedCache` indexé par cellule H3 et moteur d'inférence des limites légales par classe de route (`highway`) lorsque le tag OSM `maxspeed` est absent.
   - Exposer `GET /api/v1/drive/context` renvoyant en un seul appel le pack local (tronçons avec `maxspeed` + événements actifs dans le cône avant du véhicule) pour alimenter le speedomètre mobile sans latence.
   - Ajouter dans `UserSettings` les préférences de conduite : `speedUnit` (`KMH` | `MPH`), `speedWarningOffsetKmh` (ex. alerter dès `+5 km/h`), `voiceAlertsEnabled`.
2. **Pipeline de Télémétrie & Intelligence Passive** :
   - Ajouter le canal WebSocket `drive:telemetry` (et fallback REST batch `POST /api/v1/drive/telemetry`) stockant uniquement des agrégats éphémères dans Redis.
   - Brancher la **Preuve de Présence GPS** sur `confirmEvent` et `resolveEvent`, l'auto-résolution passive des routes barrées franchies à vitesse normale, et la détection automatique de ralentissements anormaux.

**Critère de validation M4** : Un client mobile (ou simulateur de trajet GPX) reçoit les limites de vitesse de sa zone en un appel, détecte localement une survitesse, reçoit les alertes filtrées selon son sens de marche (`heading`), et fiabilise automatiquement l'état du trafic.

---

### Jalon 5 (M5) — Organisations Officielles, Routage Intelligent, IA & Public API
> **Priorité : MOYENNE-HAUTE (Valeur ajoutée différenciante & écosystème ouvert)**

1. **Organisations & Modération Humaine (`OrganizationsModule` & `AdminModule`)** :
   - Gestion des organisations officielles, de leurs membres (`ORG_ADMIN`, `ORG_OPERATOR`), et endpoint de validation/clôture officielle d'événements.
   - Endpoints d'administration et de modération (`MODERATOR` / `ADMIN`) + traçabilité systématique dans `AuditLog`.
2. **Routage « Hazard-Aware » (`RoutingModule`)** :
   - Implémenter `RoutingEnginePort` avec **OpenRouteService** (ou OSRM), détection PostGIS `ST_DWithin` des dangers sur le tracé, génération des polygones d'évitement (`@turf/buffer`), et comparaison trajet standard vs trajet sécurisé.
3. **IA Asynchrone & Public API** :
   - Brancher `AiModerationPort` (filtre local synchrone + LLM gratuit asynchrone) et `AiVisionPort` (Gemini Flash Free sur les photos d'incidents avec fallback `UNCERTAIN`).
   - Ouvrir `/api/v1/public/...` protégé par `ApiKeyGuard` (clés hachées en base + rate-limiting dédié + documentation Swagger séparée).

**Critère de validation M5** : Une organisation vérifiée peut certifier un accident à 100 % ; le calculateur d'itinéraire propose automatiquement un détour contournant cet accident ; un service externe peut consommer l'API publique avec quota contrôlé.

---

### Jalon 6 (M6) — Industrialisation : RGPD, Analytics, Observabilité & Déploiement 1-Commande
> **Priorité : FINALE (Qualité production & conformité)**

1. **RGPD & Analytics (`GdprModule` & `AnalyticsModule`)** :
   - Remplacer la suppression brute du compte par le pipeline d'anonymisation RGPD (`SetNull` sur les événements routiers, purge des données personnelles et fichiers S3) + export asynchrone JSON des données personnelles.
   - Exposer les endpoints analytiques (heatmap H3 des zones accidentogènes, répartition par catégorie/sévérité, évolution temporelle, export CSV pour les organisations et administrateurs) et l'internationalisation serveur (`nestjs-i18n` : `fr`, `en`, `mg`).
2. **DevOps, Observabilité & Résilience** :
   - Écrire le `Dockerfile` multi-stage optimisé et le `docker-compose.yml` complet permettant de lancer toute la stack (`api`, `postgis`, `redis`, `prometheus`, `grafana`) en une seule commande.
   - Enrichir `HealthModule` avec `@nestjs/terminus` (vérification réelle de PostgreSQL/PostGIS, Redis et S3), structurer les logs avec `nestjs-pino`, et exposer `/metrics` pour les tableaux de bord Grafana (latence HTTP, connexions WebSocket actives, événements/minute).
   - Compléter la pyramide de tests : tests unitaires rapides sur la logique métier (véracité, permissions, speed-limit fallback), tests E2E sur les parcours critiques, et test de charge WebSocket.
