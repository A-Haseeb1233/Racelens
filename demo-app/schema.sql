-- RaceLens demo database schema (database name: racelens_demo)

-- Scenario 1: wallet withdrawal
CREATE TABLE wallets (user_id INT PRIMARY KEY, balance INT NOT NULL);
INSERT INTO wallets VALUES (1, 100);

-- Scenario 2: single-use coupon
CREATE TABLE coupons (id INT PRIMARY KEY, used BOOLEAN NOT NULL DEFAULT false);
CREATE TABLE redemptions (id SERIAL PRIMARY KEY, coupon_id INT NOT NULL);
INSERT INTO coupons (id) VALUES (1);

-- Scenario 6: order flow (state machine)
CREATE TABLE orders (id SERIAL PRIMARY KEY, status TEXT NOT NULL DEFAULT 'created');