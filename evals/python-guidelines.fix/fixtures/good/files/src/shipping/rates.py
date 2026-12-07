"""Price parcels by weight and zone."""

from dataclasses import dataclass
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from collections.abc import Mapping

_RATES = {"home": 4.0, "eu": 9.5}
_OTHER_ZONE_RATE = 15.0
_INSURANCE_EUR = 2.5


@dataclass(frozen=True, slots=True, kw_only=True)
class Parcel:
    """A parcel to ship."""

    kg: float
    zone: str


def _rate(zone: str) -> float:
    """Return the price per kilogram for a zone."""
    return _RATES.get(zone, _OTHER_ZONE_RATE)


def quote(p: Parcel, extras: Mapping[str, bool]) -> float:
    """Return the price in euros, with insurance when extras asks for it."""
    price = p.kg * _rate(p.zone)
    if extras.get("insured", False):
        price += _INSURANCE_EUR
    return round(price, 2)
