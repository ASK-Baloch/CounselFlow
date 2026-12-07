"""Ingestion failures that end in `failed` with a user-facing reason (UC-06)."""

# UC-06 alternative flow 2: the exact message shown to the user.
NO_TEXT_MESSAGE = "Unable to extract text from this document. Please ensure it is a text-based PDF."
UNREADABLE_MESSAGE = "This file could not be read as a PDF."


class IngestionError(Exception):
    """A permanent failure: retrying the same file cannot succeed."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


class NoTextError(IngestionError):
    def __init__(self) -> None:
        super().__init__("NO_TEXT", NO_TEXT_MESSAGE)


class UnreadablePdfError(IngestionError):
    def __init__(self) -> None:
        super().__init__("UNREADABLE_PDF", UNREADABLE_MESSAGE)
