from django.db import models


class WatchlistItem(models.Model):
    REGIONS = [("US", "EE. UU."), ("EU", "Europa"), ("OTHER", "Otro")]
    KINDS = [("EQUITY", "Acción"), ("ETF", "ETF"), ("OTHER", "Otro")]

    symbol = models.CharField(max_length=20, unique=True)
    name = models.CharField(max_length=200, blank=True)
    region = models.CharField(max_length=10, choices=REGIONS, default="OTHER")
    kind = models.CharField(max_length=10, choices=KINDS, default="OTHER")
    currency = models.CharField(max_length=10, blank=True)
    added_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["added_at"]

    def __str__(self):
        return self.symbol


class UniverseScan(models.Model):
    """Último escaneo de un índice entero (precios y fundamentales de todos sus valores)."""

    universe = models.CharField(max_length=20, primary_key=True)
    status = models.CharField(max_length=10, default="idle")  # idle | running | error
    started_at = models.DateTimeField(null=True)
    updated_at = models.DateTimeField(null=True)
    error = models.TextField(blank=True)
    rows = models.JSONField(default=list)


class Position(models.Model):
    KINDS = [("EQUITY", "Acción"), ("FUND", "Fondo")]
    SOURCES = [("YAHOO", "Yahoo"), ("MANUAL", "A mano")]

    name = models.CharField(max_length=200)
    kind = models.CharField(max_length=10, choices=KINDS, default="EQUITY")
    source = models.CharField(max_length=10, choices=SOURCES, default="YAHOO")
    symbol = models.CharField(max_length=20, blank=True)
    currency = models.CharField(max_length=10, default="EUR")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["created_at", "id"]

    def __str__(self):
        return self.name


class Movement(models.Model):
    TYPES = [("BUY", "Compra"), ("SELL", "Venta")]

    position = models.ForeignKey(Position, on_delete=models.CASCADE, related_name="movements")
    date = models.DateField()
    type = models.CharField(max_length=4, choices=TYPES)
    units = models.DecimalField(max_digits=18, decimal_places=6, null=True, blank=True)
    price = models.DecimalField(max_digits=18, decimal_places=6, null=True, blank=True)
    fx_rate = models.DecimalField(max_digits=18, decimal_places=6, null=True, blank=True)
    amount_eur = models.DecimalField(max_digits=14, decimal_places=2)
    pe = models.DecimalField(max_digits=10, decimal_places=2, null=True, blank=True)
    amount_real = models.BooleanField(default=False)  # el importe lo escribió el usuario (cargo o abono real del bróker)

    class Meta:
        ordering = ["date", "id"]


class Valuation(models.Model):
    position = models.ForeignKey(Position, on_delete=models.CASCADE, related_name="valuations")
    date = models.DateField()
    value_eur = models.DecimalField(max_digits=14, decimal_places=2)

    class Meta:
        ordering = ["date"]
        constraints = [models.UniqueConstraint(fields=["position", "date"], name="unique_valuation_per_day")]


class Dividend(models.Model):
    position = models.ForeignKey(Position, on_delete=models.CASCADE, related_name="dividends")
    date = models.DateField()
    amount_eur = models.DecimalField(max_digits=14, decimal_places=2)

    class Meta:
        ordering = ["date", "id"]


class Fund(models.Model):
    symbol = models.CharField(max_length=20, unique=True)
    isin = models.CharField(max_length=12, blank=True)
    name = models.CharField(max_length=200)
    group = models.CharField(max_length=60)
    ter = models.DecimalField(max_digits=5, decimal_places=3, null=True, blank=True)
    currency = models.CharField(max_length=10, blank=True)
    added_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["group", "name"]

    def __str__(self):
        return self.name


class PriceSeries(models.Model):
    symbol = models.CharField(max_length=20, primary_key=True)
    updated_at = models.DateTimeField()
    last_session = models.DateField()


class BacktestRun(models.Model):
    definition = models.JSONField()
    status = models.CharField(max_length=10, default="running")
    progress = models.JSONField(default=dict)
    result = models.JSONField(null=True)
    error = models.TextField(blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)


class SavedBacktest(models.Model):
    name = models.CharField(max_length=100, unique=True)
    definition = models.JSONField()
    note = models.TextField(blank=True, default="")
    result = models.JSONField(null=True, blank=True)
    tested_at = models.DateTimeField(null=True, blank=True)
    watched = models.BooleanField(null=True, default=None)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)


class Classification(models.Model):
    key = models.CharField(max_length=40, unique=True)
    kind = models.CharField(max_length=10, blank=True)
    sector = models.CharField(max_length=60, blank=True)
    sector_key = models.CharField(max_length=60, blank=True)
    industry = models.CharField(max_length=100, blank=True)
    industry_key = models.CharField(max_length=100, blank=True)
    expense_ratio = models.FloatField(null=True, blank=True)
    yahoo_sectors = models.JSONField(default=dict)
    yahoo_asset_classes = models.JSONField(default=dict)
    manual_asset_class = models.CharField(max_length=10, blank=True)
    manual_sectors = models.JSONField(null=True, blank=True)
    fetched_at = models.DateTimeField(null=True)


class EarningsDate(models.Model):
    symbol = models.CharField(max_length=20, db_index=True)
    ts_utc = models.DateTimeField()
    fetched_at = models.DateTimeField()

    class Meta:
        unique_together = ("symbol", "ts_utc")
