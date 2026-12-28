# Skidespræller Bowling v2 – Sådan spiller I! 🎳

## 1. Spil hjemme på Wi-Fi (iPhone / iPad)
Når serveren kører på din Mac, kan alle på samme Wi-Fi spille med på deres egen iPhone eller iPad:

1. Start spillet på Mac (hvis det ikke allerede kører):
   ```bash
   cd skidespraeller-v2
   npm start
   ```
2. Åbn **Online Multiplayer** → **Opret rum** i browseren (eller direkte på din iPhone).
3. På de andre iPhones/iPads: **scan QR-koden** med kameraet, eller åbn adressen der står under QR-koden (fx `http://192.168.1.136:3000`).
4. Skriv jeres navne, vælg avatar, og tryk **Start kamp!** (I kan være 2–4 spillere — også med AI!).

## 2. Gem spillet som en "app" på iPhone / iPad
1. Åbn linket i **Safari**.
2. Tryk på **Del**-knappen (firkant med pil op).
3. Vælg **Føj til hjemmeskærm**.
4. Nu får I et ikon på hjemmeskærmen, og spillet åbner i fuldskærm uden adresselinje!

## 3. Læg det gratis online (spil fra hvert jeres sted på 4G/5G)
Projektet har en færdig `render.yaml`-fil, så I kan lægge det gratis på **Render.com**:

1. Læg mappen `skidespraeller-v2` op i et privat eller offentligt GitHub-repo.
2. Opret en gratis konto på [render.com](https://render.com) → **New** → **Blueprint** (eller **Web Service**).
3. Vælg jeres repo. Render finder automatisk `render.yaml`:
   - Build Command: `npm install && npm run build`
   - Start Command: `npm start`
4. Efter ca. 1–2 minutter får I et fast `https://...onrender.com`-link, som virker overalt på iPhone, iPad og computer!

## Styring
- **Flyt kuglen:** Træk vandret nederst på skærmen.
- **Kast:** Swipe opad — hurtigere swipe = hårdere kast, og en lille bue giver **skru (hook)**.
- **Pointtavle:** Tryk øverst på pointene for at åbne den fulde 10-runders tavle.
- **Reaktioner:** Når det er en andens tur online, kan du trykke på koklokke og sjove kommentarer nederst!
