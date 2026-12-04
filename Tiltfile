# Development loop: builds images, deploys to the local cluster, live-updates code (D2).

# Only ever deploy to the local cluster from cluster.yaml, never to another one.
allow_k8s_contexts('k3d-exhibition')

# Restarts a container's process after a live update, for the web server below.
load('ext://restart_process', 'docker_build_with_restart')

# The API key's Secret, created from .env at the repository root (D27).
# quiet and echo_off keep the key out of Tilt's logs.
if not os.path.exists('.env'):
    fail('No .env file. Copy .env.example to .env and put your API key in it.')
# Tilt can't see which files a local() command reads; this re-runs the
# Tiltfile, and so updates the Secret, whenever .env changes.
watch_file('.env')
k8s_yaml(local(
    'kubectl create secret generic llm-api --namespace exhibition '
    + '--from-env-file=.env --dry-run=client -o yaml',
    quiet=True,
    echo_off=True,
))

# The cluster's add-ons: Traefik's settings, so it runs the Gateway (D110).
k8s_yaml(kustomize('deploy/platform'))

# Everything else comes from the Kustomize overlay for the local cluster (D10).
k8s_yaml(kustomize('deploy/overlays/local'))

# The runner's image, from the repository root so it includes the shared package.
# In development, Tilt copies changed files into the running container and
# bun --watch restarts the process, instead of rebuilding the image.
docker_build(
    'runner',
    '.',
    dockerfile='apps/runner/Dockerfile',
    only=['package.json', 'bun.lock', 'packages/shared', 'apps/runner'],
    entrypoint=['bun', '--watch', 'apps/runner/src/main.ts'],
    live_update=[
        sync('packages/shared/src', '/app/packages/shared/src'),
        sync('apps/runner', '/app/apps/runner'),
    ],
)
k8s_resource('runner', resource_deps=['valkey'])

# The web server's image. Unlike the runner, it restarts after every sync: Bun's dev server
# stops noticing a page file once Tilt's sync has replaced it (docs/phase-1/components/front-end.md, section 6),
# and a restart sets its watches up again. The extension wraps the entrypoint in a small
# program that restarts it when Tilt says so (D102).
docker_build_with_restart(
    'web',
    '.',
    dockerfile='apps/web/Dockerfile',
    only=['package.json', 'bun.lock', 'packages/shared', 'apps/web'],
    # The image's own command serves the built page; in development the server runs from
    # source with Bun's dev server (D16). The image sets NODE_ENV to production, so it is
    # set back here.
    entrypoint=['env', 'NODE_ENV=development', 'bun', '/app/apps/web/server/main.ts'],
    live_update=[
        sync('packages/shared/src', '/app/packages/shared/src'),
        sync('apps/web', '/app/apps/web'),
    ],
)
# The web server at http://localhost:3000. Tilt forwards to one web pod, not through the
# Service, so the Service's own routing isn't what a browser here uses.
k8s_resource('web', resource_deps=['valkey'], port_forwards=['3000:3000'])

