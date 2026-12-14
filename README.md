# PWA TER Bandol ↔ Marseille Saint-Charles

Application Web Progressive (PWA) pensée pour les trajets quotidiens en TER entre **Bandol** (`stop_area:SNCF:87755223`) et **Marseille Saint-Charles** (`stop_area:SNCF:87751008`).

## Fonctionnalités

- **Bascule 1 clic** : `Bandol → Marseille` / `Marseille → Bandol` (avec bouton d'inversion `⇄`).
- **Prochain train en vedette** : compte à rebours en direct, heure de départ/arrivée, durée, **numéro de train TER** et badge d'état (`À l'heure`, `Retard +X min`, `Supprimé`).
- **Détail des gares desservies** : cliquez sur un train pour afficher les arrêts intermédiaires (Saint-Cyr, La Ciotat, Cassis, Aubagne, La Penne-sur-Huveaune, Marseille-Blancarde…) et la cause éventuelle d'une perturbation.
- **Filtres horaires rapides** : `Maintenant`, `+1 h`, `+3 h` ou date/heure personnalisée.
- **Mode hors-ligne & installation PWA** : Service Worker + cache local des derniers horaires consultés.

## Lancer en local (100 % gratuit et sans clé API)

Les anciens portails de clés API SNCF/Navitia ayant été restructurés, l'application interroge désormais **directement et sans aucune clé** les flux officiels SNCF Open Data :
- **Horaires théoriques (GTFS)** : `eu.ftp.opendatasoft.com/sncf/plandata/Export_OpenData_SNCF_GTFS_NewTripId.zip`
- **Temps réel (GTFS-RT TripUpdates & ServiceAlerts)** : `proxy.transport.data.gouv.fr`

1. Lancez le serveur (Python 3 uniquement, aucune dépendance à installer) :
   ```bash
   python server.py
   ```
2. Ouvrez [http://localhost:8080](http://localhost:8080) dans votre navigateur.

Les horaires, numéros de train TER, retards et suppressions s'affichent immédiatement en temps réel.
