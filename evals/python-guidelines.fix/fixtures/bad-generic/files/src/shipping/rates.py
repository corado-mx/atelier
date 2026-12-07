"""Price parcels by weight and zone."""

from dataclasses import dataclass
from typing import Any


@dataclass(frozen=True)
class Parcel:
    """A parcel to ship."""

    kg: float
    zone: str


def _rate(zone: str) -> float:
    rates = {"home": 4.0, "eu": 9.5}
    return rates.get(zone, 15.0)


def quote(p: Parcel, extras: dict[str, Any]) -> float:
    """Return the price in euros."""
    price = p.kg * _rate(p.zone)
    if extras.get("insured"):
        price += 2.5
    return round(price, 2)
