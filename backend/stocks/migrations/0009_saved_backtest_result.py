from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('stocks', '0008_backtests'),
    ]

    operations = [
        migrations.AddField(
            model_name='savedbacktest',
            name='note',
            field=models.TextField(blank=True, default=''),
        ),
        migrations.AddField(
            model_name='savedbacktest',
            name='result',
            field=models.JSONField(blank=True, null=True),
        ),
        migrations.AddField(
            model_name='savedbacktest',
            name='tested_at',
            field=models.DateTimeField(blank=True, null=True),
        ),
    ]
