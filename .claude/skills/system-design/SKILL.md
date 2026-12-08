---
name: system-design
description: Explain or review a system's architecture by problem, not by box. Use when the user asks how an app should scale, why a component (load balancer, cache, queue, shards, CDN, rate limiter, circuit breaker) exists, how to design something from a blank whiteboard, or how to make requests safe to retry. Learned from the video "Give Me 44 Minutes, I'll Make System Design Click Forever" (Zachary Huang).
---

# System design: start simple, add a box only when you can name the problem it solves

The idea of the video: a diagram looks scary because it shows the boxes and hides the problems. Walk one app from 10 users to a million. Each time it breaks, add the one thing that fixes that break. Never add a box without saying which problem it solves.

## 1. One server: the baseline
- Client asks, server answers over HTTP. The server's list of things you can ask is its API (get = read, post = add something new).
- The database remembers data on disk; a status code (200 = fine, 503 = too busy, 429 = too many requests) tells the result.
- Two numbers to watch from day one: **latency** (how long one request takes) and **throughput** (requests per second). Trouble shows up here first.

## 2. Growing: problem -> fix

| What breaks | Fix | Cost or catch |
|---|---|---|
| One server too busy | Scale **up** (bigger machine) first; it is simple but has a price and a ceiling, and one machine is one point of failure. Then scale **out**: several ordinary servers | Needs a load balancer and stateless servers |
| Which server gets a request? | **Load balancer** (round robin) plus **health checks** that skip broken servers | Redundancy: more than one of each part |
| User logged out when a different server answers | **Stateless servers**: keep sessions in a shared store, not in server memory | |
| Database slow: one search reads every row | **Index** (sorted lookup, a B-tree) | Slightly slower writes, uses space |
| Database slow: the same answer asked again and again | **Cache** (for example Redis): check it first; a hit is fast, a miss asks the database and stores the answer (cache-aside) | **Stale data**: delete or update the cached answer when data changes (invalidation) and give every entry an expiry (TTL) |
| Database is the only copy and is overloaded for reads | **Read replicas**: copies for reading and for survival; failover promotes a replica if the primary dies | **Replication lag**: a read right after a write can miss it. Read your own writes from the primary |
| Database overloaded for writes | **Shards**: split data across separate databases by a **shard key** | Pick a key that matches how you read; **hotspots** when one key is huge (split the hot key); **resharding** with a plain remainder rule moves most data, so use **consistent hashing** (a ring) to move only about 1/N |
| Big files bloat the database and slow servers | **Object storage** (for example S3) for the files, links in the database | |
| Users far away load slowly | **CDN**: edge servers near users keep copies of files that are the same for everyone | Only for identical files (photos, scripts), not live or personal data |

## 3. When things go wrong
- **Work too slow to wait for** -> **message queue**: the server drops a message and answers at once; **workers** do the slow part in the background. Add workers when the queue grows. Messages can arrive at least once, so duplicates happen. A message that keeps failing goes to a **dead-letter queue** for a person to look at.
- **A request arrives twice** (retries are normal on a network) -> make actions **idempotent**: doing it twice equals doing it once.
  - If an action can be a *setting* (one vote per user per round): **upsert** guarded by a **unique constraint**.
  - If every action is new (a payment): a random **idempotency key** per request; the server saves the first answer and returns it for repeats.
  - If one message becomes many (notifications): build each ID from what it is (round + member), so a repeat builds the same ID, and skip IDs already done.
  - The web's PUT and DELETE are idempotent; POST is not guaranteed to be.
- **A bot or heavy user floods the app** -> **rate limit** at the front, before real work: a **token bucket** allows a short burst but caps the average; answer 429. Do not just add servers (you would pay for the bot).
- **One slow part takes down everything** (cascading failure; a waiting request holds a slot) ->
  1. **Timeouts**: stop waiting.
  2. **Retries with exponential backoff and jitter** (wait 1s, 2s, 4s, plus randomness), a few tries only, and only for things safe to repeat. Otherwise a retry storm.
  3. **Circuit breaker**: after several failures in a row, fail instantly for a while (open), then let one test call through (half-open), then close if it works. Show a degraded page instead of an error (**graceful degradation**).
  4. **Monitoring**: the four golden signals (latency, traffic, errors, saturation), logs for what happened, traces for where a request spent its time, and **P99** latency, because the average hides the slow few.

## 4. Using this on a blank whiteboard
1. Draw the simplest version: client, server, database.
2. State the load (requests per second, data size, how many users) and the **one** thing that breaks first.
3. Add the single fix for that break, say what it costs, then ask what breaks next.
4. Follow one request all the way through and one failure (a server dies, a retry arrives, a part slows down).
5. Stop adding boxes the moment you cannot name the problem a box solves.
(The video ends with five starter questions shown on screen; they are not in the transcript, so they are not recorded here.)

## 5. How to use this skill
- Explain by problem first, then the box. Always give the cost or catch of a fix.
- Match the size of the answer to the size of the system. Most small apps need the server, a database, an index, a cache at most, sensible retries and monitoring. Shards, consistent hashing and a CDN are for much larger load. Say so honestly.
- When reviewing a real app, list which of the problems above it already handles, which it does not, and which do not matter yet at its size.

Source: the video's content, summarised in my own words. Auto-generated captions were used, so specific figures should be re-checked against the video before being quoted.
