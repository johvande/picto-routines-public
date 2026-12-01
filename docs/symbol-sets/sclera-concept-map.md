# Sclera concept map review (S-06)

Status: **human review open.** An agent (Claude) picked one file of the Dutch Sclera bundle `nl-2026-11-02` per MVP concept on 2 Nov 2026, from the file names and by looking at the pictures where the name was unclear. Every mapping is imported with `mappingReviewed: false`. Johan (or a reviewer he names) checks each row and either confirms it or proposes another file; a changed map is a new set version (versions are immutable).

Source of truth: `packages/symbols/adapters/sclera/concept-map.json`. This table is maintained by hand next to it and `evals/concepts/mvp-concepts.json`; whoever changes the map updates the table in the same PR (no script checks this).

## Numbers

- MVP concepts: 174
- Mapped: 163 (one file each, no file used twice)
- Unmapped: 11: `daily.quiet-time`, `sleep.nap`, `sleep.good-night`, `dressing.raincoat-on`, `school.end-of-school`, `travel.school-bus`, `play.free-play`, `sport.dance-class`, `social.video-call`, `calm.deep-breath`, `calm.quiet-corner`
- Bundle: 11,487 PNG files; only the mapped files are read and stored.

## Rules used

- Prefer the plain base name (`tanden poetsen.png`, not `tanden poetsen 7.png`).
- Never a `rood` or `kruis rood` file (those mean "not allowed"); no `groen` or `leeg` variants and no step-by-step series. A test on the committed map refuses `rood`, `kruis`, `groenrood`, `groen` and `leeg`.
- The picture shows the routine action a child does; where the bundle only has the object (hat, scarf, pyjamas) the object is used and the row says so.
- No fitting picture: the concept is left out. The import report lists it under `conceptsWithoutSymbols`, and the app shows the step as unresolved with candidates (PIC-06).

Keywords per symbol: nl-BE = concept label first (step names use the first keyword, W-11), then the concept's synonyms, then the Sclera name; en = the concept label.

## Map

| Concept | nl-BE label | Sclera file | Review note |
|---|---|---|---|
| `daily.get-up` | Opstaan | `bed opstaan.png` |  |
| `daily.wake-up` | Wakker worden | `wakker worden.png` |  |
| `daily.make-bed` | Bed opmaken | `bed opmaken.png` |  |
| `daily.open-curtains` | Gordijnen open | `gordijnen openen.png` |  |
| `daily.close-curtains` | Gordijnen dicht | `gordijnen sluiten.png` |  |
| `daily.look-at-schedule` | Planning bekijken | `agenda picto vierkant.png` | A week agenda with pictograms; no day schedule picture found. |
| `daily.wait` | Wachten | `wachten op bank.png` | Waiting on a bench. |
| `daily.rest` | Rusten | `rusten slaapkamer.png` | Resting in the bedroom. |
| `daily.tidy-up` | Opruimen | `opruimen.png` |  |
| `daily.quiet-time` | Rustmoment | (none) | Unmapped. No quiet-moment picture; "time out stil zijn.png" is a time-out rule. |
| `sleep.go-to-bed` | Naar bed gaan | `bed gaan slapen.png` |  |
| `sleep.sleep` | Slapen | `slapen.png` |  |
| `sleep.nap` | Middagdutje | (none) | Unmapped. No nap picture ("middagdutje", "dutje" not in the bundle). |
| `sleep.bedtime-story` | Verhaaltje voor het slapengaan | `voorlezen.png` |  |
| `sleep.lights-out` | Licht uit | `licht uit.png` |  |
| `sleep.cuddly-toy` | Knuffel | `knuffels.png` | Teddy and doll ("knuffels"); "knuffel.png" shows two people hugging and is used for social.hug. |
| `sleep.good-night` | Slaapwel zeggen | (none) | Unmapped. No good-night picture. |
| `hygiene.toilet` | Naar het toilet | `WC.png` | Toilet; "plassen.png" is the alternative. |
| `hygiene.flush-toilet` | Doortrekken | `doorspoelen.png` | Toilet with a flush swirl. |
| `hygiene.wash-hands` | Handen wassen | `handen wassen klassieke kraan.png` |  |
| `hygiene.dry-hands` | Handen afdrogen | `handen afdrogen.png` |  |
| `hygiene.wash-face` | Gezicht wassen | `gezicht wassen.png` |  |
| `hygiene.brush-teeth` | Tanden poetsen | `tanden poetsen.png` |  |
| `hygiene.shower` | Douchen | `douchen.png` |  |
| `hygiene.bath` | In bad gaan | `bad zitten.png` | Child sitting in the bath; "bad.png" is only the tub. |
| `hygiene.wash-hair` | Haren wassen | `haar wassen.png` |  |
| `hygiene.brush-hair` | Haren kammen | `haar kammen.png` |  |
| `hygiene.dry-off` | Afdrogen | `afdrogen.png` |  |
| `hygiene.cut-nails` | Nagels knippen | `nagel knippen.png` |  |
| `hygiene.blow-nose` | Neus snuiten | `neus snuiten.png` |  |
| `hygiene.sunscreen` | Zonnecrème smeren | `zonnecreme.png` | The product, not the action; no "insmeren" picture with sun cream. |
| `hygiene.change-diaper` | Pamper verversen | `luier verversen.png` |  |
| `dressing.get-dressed` | Aankleden | `aankleden.png` |  |
| `dressing.undress` | Uitkleden | `uitkleden.png` |  |
| `dressing.underwear-on` | Ondergoed aandoen | `onderbroek aandoen.png` |  |
| `dressing.socks-on` | Kousen aandoen | `sokken aandoen.png` |  |
| `dressing.trousers-on` | Broek aandoen | `broek aandoen.png` |  |
| `dressing.shirt-on` | T-shirt aandoen | `hemd aandoen.png` | "hemd" (Flemish: shirt or vest). |
| `dressing.sweater-on` | Trui aandoen | `trui aandoen.png` |  |
| `dressing.shoes-on` | Schoenen aandoen | `schoenen aandoen.png` |  |
| `dressing.shoes-off` | Schoenen uitdoen | `schoenen uitdoen.png` |  |
| `dressing.coat-on` | Jas aan | `jas aan.png` |  |
| `dressing.coat-off` | Jas uit | `jas uitdoen.png` |  |
| `dressing.hat-on` | Muts opzetten | `muts.png` | Object only (hat); no "muts opzetten" picture. |
| `dressing.scarf-on` | Sjaal aandoen | `sjaal.png` | Object only (scarf). |
| `dressing.gloves-on` | Handschoenen aandoen | `handschoenen.png` | Object only (gloves); "wanten.png" also exists. |
| `dressing.raincoat-on` | Regenjas aandoen | (none) | Unmapped. No raincoat picture. |
| `dressing.boots-on` | Laarzen aandoen | `regenlaarzen.png` | Object only (rain boots); "laarsjes.png" also exists. |
| `dressing.pyjamas-on` | Pyjama aandoen | `pyjama.png` | Object only (pyjamas). |
| `dressing.glasses-on` | Bril opzetten | `bril.png` | Object only (glasses). |
| `meal.breakfast` | Ontbijt | `ontbijt.png` |  |
| `meal.lunch` | Middageten | `middagmaal.png` |  |
| `meal.dinner` | Avondeten | `avondmaal.png` |  |
| `meal.snack` | Vieruurtje | `vieruurtje.png` |  |
| `meal.eat` | Eten | `eten.png` |  |
| `meal.drink` | Drinken | `drinken.png` |  |
| `meal.drink-water` | Water drinken | `fles water.png` | Bottle of water (object). |
| `meal.fruit` | Fruit eten | `fruit.png` |  |
| `meal.sandwiches` | Boterhammen | `boterham eten.png` | Eating a sandwich. |
| `meal.soup` | Soep | `soep.png` |  |
| `meal.dessert` | Dessert | `dessert.png` |  |
| `meal.set-table` | Tafel dekken | `koffietafel dekken.png` | Setting a coffee table: closest "tafel dekken" picture in the bundle. |
| `meal.clear-table` | Tafel afruimen | `tafel afruimen.png` |  |
| `meal.pack-lunchbox` | Brooddoos maken | `brooddoos.png` | Lunch box (object); no "brooddoos maken" picture. |
| `school.school-day` | School | `school.png` |  |
| `school.classroom` | In de klas | `klas.png` |  |
| `school.playtime` | Speeltijd | `speeltijd.png` |  |
| `school.homework` | Huiswerk maken | `huiswerk maken.png` |  |
| `school.reading` | Lezen | `lezen.png` |  |
| `school.writing` | Schrijven | `schrijven.png` |  |
| `school.maths` | Rekenen | `rekenen.png` |  |
| `school.pack-bag` | Boekentas maken | `boekentas maken.png` |  |
| `school.unpack-bag` | Boekentas uitpakken | `boekentas uitpakken.png` |  |
| `school.teacher` | Juf of meester | `leerkracht.png` |  |
| `school.after-school-care` | Naschoolse opvang | `naschoolse opvang.png` |  |
| `school.end-of-school` | School gedaan | (none) | Unmapped. "les einde.png" (end of a lesson) is the nearest; not the end of the school day. |
| `school.circle-time` | Kring | `kring.png` |  |
| `school.music-class` | Muziekles | `muziekklas.png` | Music classroom. |
| `school.gym-class` | Turnles | `turnzaal.png` | The school gym ("turnzaal"); place.sports-hall uses "sporthal.png". |
| `travel.walk` | Wandelen | `wandelen.png` |  |
| `travel.walk-to-school` | Te voet naar school | `school gaan.png` | Child walking to school with a school bag. |
| `travel.cycle` | Fietsen | `fietsen.png` |  |
| `travel.cycle-to-school` | Fiets naar school | `fietsen fietshelm.png` | Child cycling with a helmet; no school in the picture. "fietsen.png" is used for travel.cycle. |
| `travel.car` | Met de auto | `auto.png` |  |
| `travel.bus` | Met de bus | `bus.png` |  |
| `travel.school-bus` | Schoolbus | (none) | Unmapped. No school bus; "busje.png" (minibus) not checked. |
| `travel.tram` | Met de tram | `tram.png` |  |
| `travel.train` | Met de trein | `trein.png` |  |
| `travel.metro` | Met de metro | `metro.png` |  |
| `travel.seatbelt-on` | Gordel aandoen | `veiligheidsgordel zelf aandoen.png` |  |
| `travel.helmet-on` | Fietshelm opzetten | `fietshelm.png` |  |
| `travel.cross-street` | Straat oversteken | `straat oversteken.png` |  |
| `travel.go-home` | Naar huis gaan | `huis gaan.png` |  |
| `travel.picked-up` | Opgehaald worden | `ophalen.png` |  |
| `play.free-play` | Vrij spelen | (none) | Unmapped. No plain "spelen" picture; only "spelen binnen", "spelen buiten" (used) and others. |
| `play.play-outside` | Buiten spelen | `spelen buiten.png` |  |
| `play.play-inside` | Binnen spelen | `spelen binnen.png` |  |
| `play.puzzle` | Puzzelen | `puzzelen.png` |  |
| `play.building-blocks` | Blokken bouwen | `blokken bouw.png` |  |
| `play.draw` | Tekenen | `tekenen.png` |  |
| `play.colour` | Kleuren | `kleuren.png` |  |
| `play.crafts` | Knutselen | `knutselen.png` |  |
| `play.clay` | Kleien | `plasticine.png` |  |
| `play.board-game` | Gezelschapsspel | `gezelschapsspel.png` |  |
| `play.tablet` | Tablet | `tablet computer.png` |  |
| `play.watch-tv` | Tv kijken | `tv kijken.png` |  |
| `play.listen-to-music` | Muziek luisteren | `muziek luisteren.png` |  |
| `play.sing` | Zingen | `zingen.png` |  |
| `play.dance` | Dansen | `dansen.png` |  |
| `play.read-book` | Boek lezen | `lezen zittend.png` |  |
| `play.swing` | Schommelen | `schommelen.png` |  |
| `play.sandbox` | Zandbak | `zandbak spelen.png` |  |
| `sport.swimming` | Zwemmen | `zwemmen.png` |  |
| `sport.swimming-lesson` | Zwemles | `zwemles.png` |  |
| `sport.football` | Voetbal | `voetbal.png` |  |
| `sport.gymnastics` | Turnen | `turnen.png` |  |
| `sport.running` | Lopen | `lopen.png` |  |
| `sport.trampoline` | Trampoline springen | `trampoline springen midden.png` |  |
| `sport.judo` | Judo | `Oosterse sporten.png` | Martial arts in general; no judo picture. |
| `sport.dance-class` | Dansles | (none) | Unmapped. No dance class picture; "dansen.png" is used for play.dance. |
| `sport.horse-riding` | Paardrijden | `paard rijden.png` |  |
| `sport.tennis` | Tennis | `tennis.png` |  |
| `sport.basketball` | Basketbal | `basketball.png` |  |
| `sport.hockey` | Hockey | `hockey.png` |  |
| `sport.pack-sports-bag` | Sportzak maken | `sporttas inpakken.png` |  |
| `place.home` | Thuis | `thuis.png` |  |
| `place.swimming-pool` | Zwembad | `zwembad.png` |  |
| `place.playground` | Speeltuin | `speeltuin.png` |  |
| `place.park` | Park | `park.png` |  |
| `place.supermarket` | Winkel | `supermarkt.png` |  |
| `place.bakery` | Bakker | `bakker.png` |  |
| `place.library` | Bibliotheek | `bibliotheek.png` |  |
| `place.hairdresser` | Kapper | `kapper.png` |  |
| `place.garden` | Tuin | `tuin.png` |  |
| `place.kitchen` | Keuken | `keuken.png` |  |
| `place.bathroom` | Badkamer | `badkamer.png` |  |
| `place.bedroom` | Slaapkamer | `slaapkamer.png` |  |
| `place.living-room` | Woonkamer | `woonkamer.png` |  |
| `place.sports-hall` | Sporthal | `sporthal.png` |  |
| `place.forest` | Bos | `speelbos.png` | Play forest ("speelbos"). |
| `place.sea` | Zee | `zee.png` |  |
| `home.tidy-room` | Kamer opruimen | `kamer opruimen slaapkamer.png` |  |
| `home.feed-pet` | Huisdier eten geven | `Hond eten geven.png` | Feeding the dog; "kat eten geven.png" also exists. |
| `home.walk-dog` | Hond uitlaten | `hond wandelen.png` |  |
| `home.water-plants` | Planten water geven | `planten verzorgen.png` | Caring for plants. |
| `home.laundry-basket` | Vuile was in de mand | `was wasmand doen.png` |  |
| `home.take-out-rubbish` | Vuilniszak buitenzetten | `vuilniszak.png` | Rubbish bag (object). |
| `home.vacuum` | Stofzuigen | `stofzuigen.png` |  |
| `home.help-cook` | Helpen koken | `koken.png` | Cooking. |
| `home.wash-dishes` | Afwassen | `afwassen.png` |  |
| `home.empty-dishwasher` | Vaatwas uitladen | `vaatwasser leegmaken.png` |  |
| `home.shopping` | Boodschappen doen | `winkelen.png` |  |
| `social.visit-grandparents` | Naar oma en opa | `grootouders.png` |  |
| `social.visit-friend` | Bij een vriendje spelen | `spelen ik bij vriendje.png` |  |
| `social.birthday-party` | Verjaardagsfeestje | `Verjaardag.png` |  |
| `social.playdate` | Speelafspraak | `spelen samen.png` | Playing together. |
| `social.family-time` | Samen met het gezin | `gezin.png` |  |
| `social.video-call` | Videobellen | (none) | Unmapped. Only phone calls ("gsm bellen.png"), no video call. |
| `social.hug` | Knuffelen | `knuffel.png` |  |
| `social.say-hello` | Goeiedag zeggen | `hallo zeggen.png` |  |
| `social.say-goodbye` | Dag zeggen | `dag zeggen.png` |  |
| `social.babysitter` | Babysit | `oppas.png` |  |
| `social.youth-movement` | Jeugdbeweging | `jeugdbeweging.png` |  |
| `activity.zoo` | Dierentuin | `zoo.png` |  |
| `activity.cinema` | Cinema | `cinema.png` |  |
| `activity.restaurant` | Restaurant | `restaurant.png` |  |
| `activity.museum` | Museum | `museum.png` |  |
| `activity.day-trip` | Uitstap | `uitstap.png` |  |
| `calm.deep-breath` | Diep ademen | (none) | Unmapped. No breathing picture. |
| `calm.quiet-corner` | Rusthoekje | (none) | Unmapped. "time out kamer.png" is a time-out room, not a calm corner; not used. |
| `calm.headphones-on` | Koptelefoon opzetten | `koptelefoon.png` |  |
| `calm.count-to-ten` | Tot tien tellen | `kalmeren.png` | "kalmeren": a child thinks "1 2 3 ... 10" with a stop hand. |
| `calm.ask-for-help` | Hulp vragen | `hulp vragen.png` |  |
| `calm.take-a-break` | Pauze nemen | `time out.png` | Time-out hand sign. |
