# Permanent Project Policies (Science-AI-Charts)

## 1. Critical Review Before Implementation (User Policy)
- **Question illogical requests first:** If any user request appears logically inconsistent, redundant, methodologically flawed, or likely to cause unintended side effects, **stop and challenge/clarify it first in plain German** before writing code or implementing it. Present the concrete contradiction or flaw and suggest the cleaner alternative.

## 2. Gemini API Policy
- **Never enable Google Search Grounding** (`tools: [{ googleSearch: {} }]`). The project owner does not have a paid Search Grounding subscription (see `server/utils/geminiPolicy.ts`).
- Fetch external web data via direct server-side HTTP requests and pass plain text to free-tier Gemini models (`gemini-helium` -> `gemini-4-hydrogen`, no `flash-lite` fallback anywhere — neither for research nor for translations).

## 3. Communication & Formatting
- Keep replies concise and in German unless asked otherwise.
- Avoid placing two `$` symbols in the same chat paragraph (use `USD` or `€` to prevent unintended LaTeX math rendering).
