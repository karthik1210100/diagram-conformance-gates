-- pg_dump --schema-only style
CREATE TABLE public.users (
    id bigint NOT NULL,
    email text NOT NULL,
    name text,
    phone text
);
CREATE TABLE public.orders (
    id bigint NOT NULL,
    user_id bigint,
    status text DEFAULT 'new'::text NOT NULL,
    coupon_id bigint
);
CREATE TABLE "public"."order_items" (
    "id" bigint NOT NULL,
    "order_id" bigint NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
    sku text NOT NULL
);
CREATE TABLE public.coupons (id bigint PRIMARY KEY, code text UNIQUE);
CREATE TABLE public.schema_migrations (version character varying NOT NULL);
CREATE FUNCTION public.touch() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN NEW.updated_at := now(); RETURN NEW; END; $$;
ALTER TABLE ONLY public.users ADD CONSTRAINT users_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.orders ADD CONSTRAINT orders_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.order_items ADD CONSTRAINT order_items_pkey PRIMARY KEY (id);
CREATE UNIQUE INDEX users_email_key ON public.users USING btree (email);
ALTER TABLE ONLY public.orders ADD CONSTRAINT orders_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id);
ALTER TABLE ONLY public.orders ADD CONSTRAINT orders_coupon_id_fkey FOREIGN KEY (coupon_id) REFERENCES public.coupons(id);
