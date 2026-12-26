#!/bin/bash
# Créée au premier démarrage de la base, par l'entrée pointée de l'image postgres
# (scripts/db est monté dans /docker-entrypoint-initdb.d par compose.yml).
#
# Les tests du repository Prisma vident la table avant et après chaque suite :
# `deleteMany` ne fait pas de détail. Ils doivent donc viser une base séparée,
# sinon `npm run test:db` efface les lignes que tu es en train d'observer à la main.
#
# Ce répertoire n'est lu que lors de l'initialisation du volume. Sur une machine
# où la base existe déjà, le même effet en une commande :
#
#   docker compose exec subscription-db \
#     psql -U polybird -d postgres -c "create database subscriptions_test owner polybird"
set -euo pipefail

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<-EOSQL
	CREATE DATABASE subscriptions_test OWNER $POSTGRES_USER;
EOSQL

echo "base subscriptions_test créée"
