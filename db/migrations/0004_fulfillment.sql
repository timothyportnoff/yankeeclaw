-- Physical rooms: each contributor brings their own wrapped gift. Virtual rooms: buyers are assigned after the finale.
alter table games add column mode text not null default 'physical' check (mode in ('physical', 'virtual'));
-- Virtual fulfillment: which seat buys this gift for its final holder. Private to the buyer and the host.
alter table gift_private add column buyer_seat_id text;
alter table gift_private add column purchase_confirmed_at timestamptz;
alter table gift_private add column withdrawn_at timestamptz;
