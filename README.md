# Pogoda Offroad

Aplikacja (PWA) dla kierowców **kładów, terenówek 4x4 i motocykli enduro** w Polsce: trasy drogami polnymi i leśnymi, przejezdność terenu po opadach, zakazy wjazdu, miejsca do jazdy i nagrywanie śladów GPS.

Publikacja: https://6dfbttgnn6-max.github.io/pogoda/ (GitHub Pages, aktualizacja po scaleniu do `main`).

## Zakładki

| Zakładka | Co robi |
|---|---|
| **Warunki** | Przejezdność dróg gruntowych w okolicy teraz i przez 48 h (błoto, zmarznięty grunt, roztopy, śnieg), wiatr w lesie, zachód słońca, przygotowanie do jazdy, ostrzeżenia IMGW. |
| **Trasa** | Trasa A→B z przewagą dróg polnych i leśnych, wyznaczana w telefonie. Komunikaty: przejezdna / nieprzejezdna, zakazy, jak się przygotować. Zapis do bazy i eksport GPX. |
| **Mapa** | Drogi w oglądanym obszarze: **zielone** leśne/polne/gruntowe dozwolone, **niebieskie** asfalt i drogi publiczne, **czerwone (przerywane)** zakaz wjazdu. Stuknięcie pokazuje typ drogi i powód zakazu. |
| **Miejsca** | Tory i ośrodki offroad, żwirownie i wyrobiska, wzniesienia w promieniu 10–30 km, z przyciskiem „Prowadź tutaj”. |
| **Ślady** | Nagrywanie GPS (ekran nie gaśnie, zapis na bieżąco), ostrzeżenie przy wjeździe na drogę z zakazem, lokalna baza śladów, import i eksport GPX. |

## Jak działa wyznaczanie tras

Bez własnego serwera. Aplikacja pobiera kafelki wektorowe OpenFreeMap (z14) z korytarza między startem a celem (Szreńsk–Żuromin: ok. 140 kafelków, 1,1 MB), buduje z nich sieć dróg i liczy trasę algorytmem A* (ok. 0,3 s). Kafelki przycinają drogi na granicach i gubią część skrzyżowań, więc ślepe końce dróg są sklejane z najbliższym odcinkiem w promieniu ok. 20 m. Odcinki z zakazem są pomijane, a jeśli nie ma legalnej trasy, aplikacja pokazuje trasę z zakazanymi odcinkami zaznaczonymi na czerwono. Limit: ok. 50–60 km w linii prostej.

## Status prawny dróg (`src/offroad/legal.ts`)

| Sytuacja | Status | Podstawa |
|---|---|---|
| Droga leśna (poza drogami publicznymi) | **Zakaz**, chyba że znak dopuszcza ruch | ustawa o lasach, art. 29 |
| Park narodowy, rezerwat (poza drogami publicznymi) | **Zakaz** | ustawa o ochronie przyrody |
| Ścieżka piesza / rowerowa | **Zakaz** dla pojazdów silnikowych | |
| `access=no` w OSM, autostrada, ekspresówka | **Zakaz** | |
| Droga polna poza lasem | Dozwolona, ale może być prywatna | |
| Droga publiczna | Dozwolona dla pojazdów zarejestrowanych i z OC | |

Dane OSM nie zawierają znaków przy wjazdach do lasu ani informacji o własności dróg polnych. Ocena jest automatyczna i nie zastępuje znaków w terenie. Żwirownie są oznaczone jako **wymagające zgody właściciela**.

## Przejezdność (`src/offroad/trafficability.ts`)

Opad z 24/48 h, wilgotność wierzchniej warstwy gleby, temperatura gruntu (zmarznięcie, roztopy), pokrywa śnieżna z progami zależnymi od pojazdu. Poziomy: przejezdna, z utrudnieniami, trudna, nieprzejezdna. To heurystyka do zweryfikowania w praktyce.

## Dane i licencje

- Prognoza: Open-Meteo (CC BY 4.0, **darmowe API tylko do użytku niekomercyjnego**, limity na adres IP).
- Ostrzeżenia: IMGW-PIB.
- Mapa, drogi, lasy, obszary chronione, żwirownie, szczyty: © OpenStreetMap contributors (ODbL) przez OpenFreeMap.
- Wyszukiwarka i tory: Photon (komoot).
- Kontur Polski: Natural Earth. Granice powiatów: OSM.

## Uruchomienie

```bash
npm install
npm run dev
npm test           # testy jednostkowe (router na prawdziwych kafelkach, przejezdność, zakazy, GPX, miejsca)
npm run build      # BASE=/pogoda/ npm run build dla GitHub Pages
```

`?demo` w adresie włącza dane pogodowe demonstracyjne (oznaczone w interfejsie).

## Ograniczenia

1. Baza śladów jest lokalna (IndexedDB w telefonie). Wspólna baza dla wielu użytkowników wymaga serwera.
2. Przeglądarka wstrzymuje GPS przy zablokowanym ekranie, więc podczas nagrywania ekran musi pozostać włączony.
3. Na iPhonie aplikacja webowa nie wysyła powiadomień w tle bez serwera push.
4. Trasy terenowe zależą od kompletności OSM: droga może być zarośnięta, zamknięta lub prywatna.
