-- Core schema: accounts and sessions, yards with their delivery rates,
-- listings with photos, delivery requests, inquiries and the route cache.
-- Money is stored as integer cents. Coordinates are WGS84 degrees.

create table users (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  password_hash text not null,
  display_name text not null check (length(display_name) between 1 and 80),
  phone text,
  role text not null check (role in ('buyer', 'yard_manager')),
  created_at timestamptz not null default now()
);
-- Emails are matched case-insensitively at sign-in and must be unique that way too.
create unique index users_email_lower_key on users (lower(email));

-- Server-side sessions. The cookie holds a random token; only its SHA-256 is
-- stored, so a leaked database cannot be replayed as live sessions.
create table sessions (
  id text primary key,
  user_id uuid not null references users (id) on delete cascade,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  expires_at timestamptz not null,
  ip inet,
  user_agent text
);
create index sessions_user_id_idx on sessions (user_id);
create index sessions_expires_at_idx on sessions (expires_at);

-- Failed and successful sign-ins, used to slow down password guessing per
-- email address and per IP address.
create table login_attempts (
  id bigint generated always as identity primary key,
  email text not null,
  ip inet,
  succeeded boolean not null,
  attempted_at timestamptz not null default now()
);
create index login_attempts_email_idx on login_attempts (lower(email), attempted_at desc);
create index login_attempts_ip_idx on login_attempts (ip, attempted_at desc);

create table yards (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name text not null,
  about text not null default '',
  phone text not null,
  email text not null,
  address_line text not null,
  city text not null,
  state text not null,
  zip text not null,
  lat double precision not null,
  lng double precision not null,
  hours text not null default '',
  -- Delivery rates. truck_class: a flat fee per trip for each truck class.
  -- per_mile: a rate per route mile per trip with a minimum fee per trip.
  pricing_mode text not null check (pricing_mode in ('truck_class', 'per_mile')),
  per_mile_cents integer check (per_mile_cents > 0),
  minimum_fee_cents integer check (minimum_fee_cents >= 0),
  max_radius_miles numeric(5, 1) not null check (max_radius_miles > 0 and max_radius_miles <= 300),
  rates_updated_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  constraint yards_per_mile_rates_present check (
    pricing_mode <> 'per_mile' or (per_mile_cents is not null and minimum_fee_cents is not null)
  )
);

-- A yard manager belongs to exactly one yard; a yard can have several managers.
create table yard_managers (
  user_id uuid primary key references users (id) on delete cascade,
  yard_id uuid not null references yards (id) on delete cascade
);
create index yard_managers_yard_id_idx on yard_managers (yard_id);

-- Trucks decide trips in both pricing modes; flat_fee_cents is only used in truck_class mode.
create table truck_classes (
  id uuid primary key default gen_random_uuid(),
  yard_id uuid not null references yards (id) on delete cascade,
  name text not null check (length(name) between 1 and 60),
  capacity_cubic_yards numeric(6, 2) not null check (capacity_cubic_yards > 0),
  payload_tons numeric(6, 2) not null check (payload_tons > 0),
  flat_fee_cents integer check (flat_fee_cents >= 0),
  sort_order integer not null default 0
);
create index truck_classes_yard_id_idx on truck_classes (yard_id, sort_order);

create table listings (
  id uuid primary key default gen_random_uuid(),
  yard_id uuid not null references yards (id) on delete cascade,
  title text not null check (length(title) between 3 and 120),
  description text not null default '',
  material_type text not null check (
    material_type in ('mulch', 'soil', 'compost', 'gravel', 'sand', 'decomposed-granite', 'river-rock', 'boulders', 'flagstone')
  ),
  grade text not null default '',
  unit text not null check (unit in ('cubic_yard', 'ton', 'each')),
  price_cents integer not null check (price_cents > 0),
  min_quantity numeric(8, 1) not null check (min_quantity > 0),
  max_quantity numeric(8, 1) not null,
  -- Space and weight of one unit on a truck. For cubic yards the volume is 1
  -- and the weight is the material's density; for tons it is the reverse.
  cubic_yards_per_unit numeric(9, 4) not null check (cubic_yards_per_unit > 0),
  tons_per_unit numeric(9, 4) not null check (tons_per_unit > 0),
  pickup_address text not null,
  pickup_zip text,
  pickup_lat double precision not null,
  pickup_lng double precision not null,
  status text not null default 'active' check (status in ('active', 'paused')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  search_vector tsvector generated always as (
    setweight(to_tsvector('english', coalesce(title, '')), 'A') ||
    setweight(to_tsvector('english', coalesce(grade, '')), 'B') ||
    setweight(to_tsvector('english', coalesce(description, '')), 'C')
  ) stored,
  constraint listings_quantity_range check (max_quantity >= min_quantity)
);
create index listings_status_created_idx on listings (status, created_at desc);
create index listings_yard_id_idx on listings (yard_id);
create index listings_search_idx on listings using gin (search_vector);

create table listing_photos (
  id uuid primary key default gen_random_uuid(),
  listing_id uuid not null references listings (id) on delete cascade,
  large_key text not null,
  thumb_key text not null,
  width integer not null check (width > 0),
  height integer not null check (height > 0),
  sort_order integer not null default 0
);
create index listing_photos_listing_id_idx on listing_photos (listing_id, sort_order);

-- An order request sent to the yard. No payment is taken; the yard confirms
-- by reply. The quote shown to the buyer is frozen here so later rate
-- changes never rewrite what was requested.
create table delivery_requests (
  id uuid primary key default gen_random_uuid(),
  listing_id uuid not null references listings (id) on delete restrict,
  yard_id uuid not null references yards (id) on delete cascade,
  buyer_id uuid not null references users (id) on delete cascade,
  quantity numeric(8, 1) not null check (quantity > 0),
  delivery_address text not null,
  delivery_zip text,
  delivery_lat double precision not null,
  delivery_lng double precision not null,
  preferred_date date,
  contact_phone text,
  notes text not null default '',
  material_cents integer not null check (material_cents >= 0),
  delivery_cents integer not null check (delivery_cents >= 0),
  total_cents integer not null check (total_cents >= 0),
  distance_miles numeric(6, 1) not null,
  truck_summary text not null,
  distance_source text not null,
  quote jsonb not null,
  status text not null default 'new' check (status in ('new', 'replied', 'closed')),
  yard_reply text,
  replied_at timestamptz,
  closed_at timestamptz,
  submitted_ip inet,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index delivery_requests_yard_idx on delivery_requests (yard_id, status, created_at desc);
create index delivery_requests_buyer_idx on delivery_requests (buyer_id, created_at desc);

create table inquiries (
  id uuid primary key default gen_random_uuid(),
  listing_id uuid references listings (id) on delete set null,
  yard_id uuid not null references yards (id) on delete cascade,
  buyer_id uuid not null references users (id) on delete cascade,
  message text not null check (length(message) between 1 and 2000),
  status text not null default 'new' check (status in ('new', 'replied', 'closed')),
  yard_reply text,
  replied_at timestamptz,
  closed_at timestamptz,
  submitted_ip inet,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index inquiries_yard_idx on inquiries (yard_id, status, created_at desc);
create index inquiries_buyer_idx on inquiries (buyer_id, created_at desc);

-- Route distances by origin and destination (coordinates rounded to ~1 m),
-- so repeat quotes for the same pair do not call the routing API again.
-- A null distance records "no route" so it is not retried on every page view.
create table route_cache (
  provider text not null,
  origin_key text not null,
  destination_key text not null,
  distance_meters integer,
  duration_seconds integer,
  fetched_at timestamptz not null default now(),
  primary key (provider, origin_key, destination_key)
);
create index route_cache_fetched_at_idx on route_cache (fetched_at);
