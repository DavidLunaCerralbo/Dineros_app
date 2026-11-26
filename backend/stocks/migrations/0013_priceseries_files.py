import datetime

from django.db import migrations, models


def clear_series(apps, schema_editor):
    # El JSON guardado es ajustado y no se puede convertir a nominal: el almacén se vuelve a llenar desde Yahoo
    apps.get_model("stocks", "PriceSeries").objects.all().delete()


class Migration(migrations.Migration):

    dependencies = [
        ("stocks", "0012_earningsdate"),
    ]

    operations = [
        migrations.RunPython(clear_series, migrations.RunPython.noop),
        migrations.RemoveField(model_name="priceseries", name="data"),
        migrations.AddField(
            model_name="priceseries",
            name="last_session",
            field=models.DateField(default=datetime.date(2000, 1, 1)),
            preserve_default=False,
        ),
    ]
