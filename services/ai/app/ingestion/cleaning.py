"""SRS-20: remove headers/footers, hyphenation artifacts and redundant whitespace."""

import re
from collections import Counter

from app.ingestion.errors import NoTextError
from app.ingestion.models import CleanPage, RawPage, TextBlock
from app.settings import Settings

_DIGITS = re.compile(r"\d+")
_SPACES = re.compile(r"[ \t\xa0]+")
# A word broken across lines: "inter-\nnational" -> "international" (lowercase continuation only,
# so real hyphenated compounds such as "Non-\nDisclosure" keep their hyphen).
_LINE_HYPHEN = re.compile(r"(\w)-\n(?=[a-z])")
# A compound split at its hyphen: keep the hyphen, drop the line break ("Non-\nDisclosure").
_COMPOUND_HYPHEN = re.compile(r"(\w-)\n(?=\w)")
# Lines that are only a page number: "3", "- 3 -", "Page 3", "Page 3 of 10".
_PAGE_NUMBER = re.compile(r"^\W*(page\s*)?\d+(\s*(of|/)\s*\d+)?\W*$", re.IGNORECASE)


def _signature(text: str) -> str:
    """Text with numbers masked, so "Page 2 of 9" and "Page 3 of 9" count as the same footer."""
    return _SPACES.sub(" ", _DIGITS.sub("#", text)).strip().lower()


def _in_band(block: TextBlock, page: RawPage, band: float) -> bool:
    return block.bottom <= page.height * band or block.top >= page.height * (1 - band)


def _repeated_band_signatures(pages: list[RawPage], settings: Settings) -> set[str]:
    counts: Counter[str] = Counter()
    for page in pages:
        # Each signature counts once per page.
        counts.update(
            {
                _signature(b.text)
                for b in page.blocks
                if _in_band(b, page, settings.header_footer_band)
            }
        )
    threshold = max(
        settings.header_footer_min_repeat_pages,
        len(pages) * settings.header_footer_min_share,
    )
    return {sig for sig, n in counts.items() if n >= threshold}


def _clean_paragraph(text: str) -> str:
    text = _COMPOUND_HYPHEN.sub(r"\1", _LINE_HYPHEN.sub(r"\1", text))
    lines = (_SPACES.sub(" ", line).strip() for line in text.splitlines())
    return " ".join(line for line in lines if line)


def clean_pages(pages: list[RawPage], settings: Settings) -> list[CleanPage]:
    """Returns one clean page per input page; raises NoTextError if no text remains (UC-06)."""
    repeated = _repeated_band_signatures(pages, settings)
    cleaned: list[CleanPage] = []
    for page in pages:
        paragraphs: list[str] = []
        for block in page.blocks:
            if _in_band(block, page, settings.header_footer_band) and (
                _signature(block.text) in repeated or _PAGE_NUMBER.match(block.text.strip())
            ):
                continue
            paragraph = _clean_paragraph(block.text)
            if paragraph:
                paragraphs.append(paragraph)
        cleaned.append(CleanPage(page_number=page.page_number, text="\n\n".join(paragraphs)))
    if not any(page.text for page in cleaned):
        raise NoTextError
    return cleaned
