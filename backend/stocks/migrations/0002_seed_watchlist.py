from django.db import migrations

SEED = [
    ("AAPL", "Apple Inc.", "US", "EQUITY", "USD"),
    ("MSFT", "Microsoft Corporation", "US", "EQUITY", "USD"),
    ("NVDA", "NVIDIA Corporation", "US", "EQUITY", "USD"),
    ("SAN.MC", "Banco Santander, S.A.", "EU", "EQUITY", "EUR"),
    ("ITX.MC", "Industria de Diseño Textil, S.A.", "EU", "EQUITY", "EUR"),
    ("ASML.AS", "ASML Holding N.V.", "EU", "EQUITY", "EUR"),
    ("SPY", "SPDR S&P 500 ETF Trust", "US", "ETF", "USD"),
    ("VWCE.DE", "Vanguard FTSE All-World UCITS ETF (Acc)", "EU", "ETF", "EUR"),
]


def seed(apps, schema_editor):
    Item = apps.get_model("stocks", "WatchlistItem")
    for symbol, name, region, kind, currency in SEED:
        Item.objects.get_or_create(symbol=symbol, defaults=dict(name=name, region=region, kind=kind, currency=currency))


class Migration(migrations.Migration):
    dependencies = [("stocks", "0001_initial")]
    operations = [migrations.RunPython(seed, migrations.RunPython.noop)]
