# Sourced by the demo scripts after entering the repository root.
demo_compose() {
  docker compose --env-file scripts/demo.env -f docker-compose.yml -f docker-compose.demo.yml "$@"
}
