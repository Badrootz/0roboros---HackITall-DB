# Prior art — who tried "prove you're a real person nearby" before, and how it got gamed

Use for the pitch ("we learned from these") and for the trust engine's defences.

## Nintendo 3DS StreetPass (2011)
Two consoles passing each other exchange data automatically over local wireless — exactly our "met N real people" idea.
**How it was gamed — "Homepass":** Nintendo also let consoles get StreetPass hits at official Wi-Fi relay
points in shops. People cloned those access points at home (spoofing their MAC addresses) and farmed
hundreds of "encounters" without meeting anyone.
**Lesson:** an identifier that is static or copyable can be replayed. → Our BLE IDs **rotate every 15 min, are
issued/registered through the server**, and a contact only counts if **both** phones report it.

## Pokémon GO (location-based game)
Progress depends on physically walking around — GPS is the proof of real-world activity.
**How it was gamed:** GPS spoofing apps (fake location, joystick to "walk"), rooted/jailbroken phones,
emulators, multi-accounting with device farms. (VPNs only change the IP, not GPS — the useful signal is
when IP region and GPS/timezone **disagree**.)
**How the game fought back:** "impossible travel" checks (teleporting faster than possible → soft ban,
which led players to follow community "cooldown" tables), detection of mock-location / rooted devices,
device integrity checks.
**Lesson:** → we flag `mocked_samples`, check **speed between summaries** (impossible travel), compare
IP country vs timezone, and plan device attestation (Play Integrity) for the real product.

## What this means for 0roboros
| attack seen in the wild | our defence |
|---|---|
| replaying a copied identifier (Homepass) | rotating server-registered BLE IDs, mutual reports only |
| farming encounters between own devices | contacts weighted by the **peer's** trust; a cluster of new devices that only see each other stays low |
| GPS spoofing apps | Android `mocked` flag, impossible-travel check, routine too regular = suspicious |
| VPN | IP country vs device timezone/locale mismatch |
| emulators / device farms | env flags (software GPU, automation), attestation on the roadmap |

Honest limit for the jury: a determined attacker with real phones carried by paid people still passes —
we raise the cost per fake identity from "one script" to "one real phone + a real life".
