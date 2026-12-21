# TabEcho

Rozszerzenie do Chrome (Manifest V3) do wykrywania, podświetlania i zamykania zduplikowanych zakładek, wzorowane na mechanizmie z Opery. Opcjonalnie pozwala grupować karty według domeny.

## Funkcje

- Wykrywanie duplikatów w bieżącym oknie, w obrębie grup kart lub we wszystkich oknach.
- Tryby porównywania adresów URL: dokładny URL, ignorowanie `#hash`, usuwanie parametrów śledzących (`utm_*`, `fbclid`, `gclid` itp.) oraz ignorowanie query stringa.
- Strategia wyboru zachowywanej karty (aktywna/najstarsza/najnowsza) z możliwością ręcznego wskazania kopii w popupie.
- Ochrona kart przypiętych, odtwarzających dźwięk oraz białej listy domen.
- Atomowe cofanie zamknięcia kart (łącznie z próbą przywrócenia do oryginalnej grupy).
- Opcjonalne automatyczne zamykanie nowo otwartych duplikatów.
- Opcjonalne grupowanie kart według domeny z ponownym użyciem istniejących grup.
- Podświetlanie duplikatów na paskach zakładek, menu kontekstowe oraz skróty klawiszowe (`Alt+Shift+D`, `Alt+Shift+H`).
- Tryb **Panelu bocznego Chrome (`chrome.sidePanel`)** — otwierany jednym kliknięciem z nagłówka popupu, menu kontekstowego lub ustawiany jako domyślny widok po kliknięciu ikony.
- Obsługa motywu jasnego, ciemnego i systemowego bez migotania przy starcie.

## Stos technologiczny

- TypeScript 5.9 (`strict`)
- Vite 7
- Vitest 3
- Vanilla DOM + natywne CSS (`light-dark()`, `popover`, `base-select`)
- Lucide icons
- Chrome Extensions API (Manifest V3)

## Komendy

```bash
pnpm install
pnpm dev         # budowanie w trybie watch do dist/
pnpm typecheck   # sprawdzanie typów TypeScript
pnpm test        # testy jednostkowe (Vitest)
pnpm build       # build produkcyjny do dist/
```

## Ładowanie w Chrome

1. Uruchom `pnpm build`.
2. Otwórz `chrome://extensions`.
3. Włącz **Tryb programisty** w prawym górnym rogu.
4. Kliknij **Załaduj rozpakowane** i wskaż katalog `dist/`.

## Struktura katalogów

```text
src/
  background/   # service worker MV3: akcje, badge, undo, menu kontekstowe, snapshoty
  options/      # strona ustawień rozszerzenia
  popup/        # okno popup: stan, widoki, skróty klawiszowe, akcje
  shared/       # logika współdzielona: dedup, URL normalizer, settings, pluralize, typy
  ui/           # komponenty DOM, messaging, zarządzanie motywem, style CSS
public/
  icons/        # wyrenderowane ikony PNG (16/32/48/128)
  manifest.json # manifest MV3
  theme-init.js # synchroniczna inicjalizacja motywu przed załadowaniem CSS
design/
  logo/         # źródłowe pliki SVG logo i ikon
tests/          # testy jednostkowe (Vitest)
```
