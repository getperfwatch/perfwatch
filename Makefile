.PHONY: install demo up down logs ps shell artisan crux lab flush backup test deploy rollback a11y-self a11y-self-all a11y-calibrate

install:        ## Create .env, build and start everything
	./install.sh

demo:           ## Install and load a demo site with synthetic data
	./install.sh --demo

up:
	@# The version shown in the sidebar and on the Upgrade page: 1.2.3, or 1.2.3-4-gabc1234 for commits after it
	@# (full release tags only, not the moving v1 tag).
	git describe --tags --match 'v[0-9]*.[0-9]*.[0-9]*' --always 2>/dev/null | sed 's/^v//' > src/VERSION || true
	@# Not "up --build": app and scheduler share an image, and building it for both at once fails on a first build ("already exists").
	docker compose build app lab-worker
	docker compose up -d

down:
	docker compose down

logs:
	docker compose logs -f --tail=100

ps:
	docker compose ps

shell:          ## Shell inside the app container
	docker compose exec app sh

artisan:        ## make artisan cmd="perf:site Main https://www.example.com"
	docker compose exec app php artisan $(cmd)

crux:           ## Pull CrUX data now
	docker compose exec app php artisan perf:crux

lab:            ## Queue lab tests for every site now
	docker compose exec app php artisan perf:lab --now

flush:          ## Move buffered beacons into ClickHouse now
	docker compose exec app php artisan perf:flush

backup:         ## Back up Postgres and ClickHouse (server)
	./deploy/backup.sh

a11y-self:      ## Scan PerfWatch's own pages for accessibility: make a11y-self url="http://app:8080/share/<token>?to=/sites/1/accessibility"
	docker compose run --rm --no-deps -e LAB_ALLOW_PRIVATE_HOSTS=app lab-worker node self-scan.js $(flags) $(url)

a11y-self-all:  ## Scan PerfWatch's main pages for accessibility through a temporary share link (the demo shop, else the first site); fails on serious A/AA problems (flags=--aaa lists AAA-only ones too)
	@urls="$$(docker compose exec -T app php artisan a11y:self-urls | tail -n 1)"; \
	docker compose run --rm --no-deps -e LAB_ALLOW_PRIVATE_HOSTS=app lab-worker node self-scan.js $(flags) $$urls; status=$$?; \
	docker compose exec -T app php artisan a11y:self-urls --clean; exit $$status

a11y-calibrate: ## Scan a list of public sites with every accessibility check, to compare before and after a change: make a11y-calibrate [urls="https://…"] > before.txt
	docker compose run --rm --no-deps lab-worker node calibrate.js $(urls)

test:           ## Run the feature tests (own ClickHouse database, in-memory SQLite)
	docker compose --profile test run --rm --build test

deploy:         ## Ship the committed code to the server in deploy/target (rolls back if unhealthy)
	./deploy/update.sh

rollback:       ## Put the previous release back on the server
	./deploy/update.sh --rollback
