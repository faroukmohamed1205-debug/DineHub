# Sourced by the demo scripts after entering the repository root.
demo_options=()
case "${1:-}" in
  "") ;;
  --marketplace)
    # Use a dedicated project (including its own database volume).
    demo_options=(-p dinehub-marketplace -f docker-compose.marketplace.yml)
    ;;
  *) echo "Usage: bash $0 [--marketplace]" >&2; exit 2 ;;
esac

demo_compose() {
  docker compose --env-file scripts/demo.env -f docker-compose.yml -f docker-compose.demo.yml "${demo_options[@]}" "$@"
}
