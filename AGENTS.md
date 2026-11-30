# OMNI : repères pour les agents

## Objectif

Faire de OMNI l’agent IA le plus capable du monde. Chaque fonctionnalité doit
donner de nouvelles capacités au LLM derrière OMNI. Le code fournit les outils,
leurs permissions et leur exécution ; le LLM comprend la demande, choisit les
outils et organise les actions. Ne pas coder en dur des scénarios ou des réponses
qui remplacent son raisonnement.

Une capacité n’est utilisable que si le LLM la connaît : exposer son schéma,
décrire sur quel appareil elle agit, ses chemins et ses permissions, et renvoyer
des résultats exploitables. Avant d’ajouter une fonctionnalité, lire le code :
elle existe peut-être déjà mais n’est pas branchée dans la boucle de l’agent.
Un refus injustifié se corrige en vérifiant les outils et le contexte réellement
transmis au modèle. Vérifier l’action avant d’annoncer sa réussite.

## Un seul code, les mêmes capacités partout

- Tous les OMNI (device, téléphone Android, futurs supports) doivent avoir les
  mêmes capacités, quelle que soit la plateforme et quel que soit le modèle qui
  réfléchit. Une capacité ajoutée sur un support est ajoutée sur tous dans le
  même changement ; un écart restant est un défaut à corriger, pas un état normal.
- Un seul code commun, le plus possible : noms d’outils, schémas, descriptions,
  pagination, affichage, accès web et règles de sécurité vivent dans `shared/`
  (code sans dépendance Node ni navigateur) et sont importés par chaque support.
  Ne jamais recopier ni réécrire un outil pour une plateforme.
- Seul le code réellement propre à une plateforme reste à part, réduit à des
  primitives : accès disque et permissions, mémoire, écran, pile réseau, shell.
  Chaque support les fournit au catalogue commun ; une primitive absente retire
  l’outil correspondant au lieu de créer une variante.
- Catalogue des outils de l’agent : `shared/tools.mjs` (fichiers, mémoire,
  `show`, shell) et `shared/web-tools.mjs` (`web_search`, `web_fetch`) ; garde
  réseau commune dans `shared/public-web.mjs`. Primitives du device :
  `bridge/local-tools.mjs` et `bridge/net.mjs` ; primitives du téléphone :
  `shared/android-agent.mjs`, `src/lib/device.ts` et `OmniFilesPlugin.kt`.
  `test/device-tools.test.mjs` vérifie que téléphone et device exposent exactement
  les mêmes définitions.

## Application Android et Capacitor

- Application Capacitor, identifiant `dev.saias_omni.app`, origine
  `https://omni.localhost`. Interface React/Vite dans `src/`, projet natif dans
  `android/`, plugins Kotlin dans `android/app/src/main/java/dev/saias_omni/app/`.
- `src/lib/device.ts` orchestre l’agent Android. `shared/android-agent.mjs`
  branche le téléphone sur le catalogue commun ; `shared/device-agent.mjs` expose
  les outils du device connecté. Les outils `device_*` agissent sur le device, les outils
  sans préfixe sur Android (fichiers, mémoire, écran, recherche web depuis le
  téléphone, même sans device) ; `upload_to_device` utilise le transfert natif existant.
  En mode complet, `device_run_command` réutilise le shell du device. Ne pas réduire
  silencieusement ses capacités lors d’un changement de transport ou de modèle.
  `show(image=chemin_appareil)` ouvre le visualiseur d’images existant sur le téléphone.
- Le device peut fournir l’inférence via `/inference` sans exécuter lui-même les
  appels proposés. La boucle Android les distribue au bon appareil ; les outils
  device passent par `/device-tools` et respectent les permissions du bridge.
- Après une modification web : `npm run build`, puis `npx cap sync android`
  avant de construire l’APK. Une modification locale ne met pas à jour l’APK
  déjà installée. Garder les sources natives dans Git, pas les assets copiés.

## GitHub Actions et installation

- Dépôt personnel : `saias-o/Omni`, remote `origin`. Le workflow
  `.github/workflows/android.yml` construit et signe l’APK sur un push vers
  `main`, `master` ou `codex/**`, ou via `workflow_dispatch`.
- Quand une livraison Android est demandée, pousser les changements concernés,
  suivre le run jusqu’à son résultat, puis télécharger son artefact
  `omni-android-<numéro>`. Vérifier que le run correspond au commit livré.
  Commandes utiles : `gh run list`, `gh run view`, `gh run download` avec
  `--repo saias-o/Omni`.
- Garder la même signature pour les mises à jour. Les secrets `ANDROID_*` sont
  configurés dans GitHub ; la sauvegarde privée est dans `.android-signing/`.
  Ne jamais publier les clés, les secrets ou `.env.local`.
- ADB est disponible dans `.tools/platform-tools/adb.exe` si absent du PATH.
  Vérifier `adb devices -l`, installer avec `adb install -r <apk>`, puis ouvrir
  avec `adb shell am start -W -n dev.saias_omni.app/.MainActivity`.
  Ne pas désinstaller l’application ni effacer ses données pour une mise à jour.
- Vérifier sur le téléphone : ouverture, connexion device, outils concernés et
  résultat réel. Ne pas confondre build réussi et fonctionnalité validée.
  Configuration distante et détails : `docs/android.md`.

## Vérifications et exploitation

- En mode compact, chaque requête au modèle est limitée à 10 000 tokens d’entrée au total. Compter les consignes système, les schémas des outils, l’historique, les résultats des outils et le message courant. Appliquer la limite avant l’inférence.

- Sur ce device, le propriétaire autorise Claude, ChatGPT, Codex et tout autre agent intervenant sur ce dépôt à lancer Omni en mode complet, avec les droits du compte Windows. C'est le mode par défaut si le modèle sélectionné pour le lancement a au moins 3,9 milliards de paramètres. Si sa taille est inférieure ou inconnue, lancer en lecture seule. Cette règle s'applique au lancement. L'utilisateur peut choisir librement un modèle dans les paramètres d'Omni après le démarrage. Pour Omni intégré à SAIAS, utiliser `saias omni --open` depuis le dépôt parent afin que le lanceur applique cette règle.
- Vérifier avec les tests pertinents, `npm run lint`, `npm run build` et
  `npx cap sync android`. Les tests du bridge nécessitent les connexions locales.
- Pour lancer Omni à distance avec actions, vérifier le même seuil, puis utiliser
  `npm run remote:writes`. Tailscale relie
  les appareils. `.env.local` contient la configuration locale. Identifier les
  processus OMNI avant un redémarrage ; ne pas arrêter les autres processus Node.
- Respecter les dossiers partagés et les permissions existantes. Expliquer un
  blocage réel précisément ; ne pas déclarer une action impossible sans vérifier
  les capacités disponibles. Ne pas supposer l’outillage absent : inspecter
  notamment `.tools/`, le téléphone connecté et les builds GitHub existants.
