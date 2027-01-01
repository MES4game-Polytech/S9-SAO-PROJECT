#!/bin/bash
# Créée au premier démarrage de la base par l'entrypoint de l'image postgres
# (registration/scripts/db est monté dans /docker-entrypoint-initdb.d par compose.yml).
#
# Les tests d'intégration vident la table avant et après chaque test (deleteMany) :
# ils doivent donc viser une base séparée (`registration_test`) afin de ne pas
# effacer les données observées dans la base de développement (`registration`).
#
# Ce répertoire n'est lu que lors de l'initialisation du volume. Si le volume
# existe déjà :
#
#   docker compose exec registration-db \
#     psql -U polybird -d postgres -c "CREATE DATABASE registration_test OWNER polybird;"
set -euo pipefail

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<-EOSQL
	CREATE DATABASE registration_test OWNER $POSTGRES_USER;
EOSQL

echo "base registration_test créée"
