from rest_framework import serializers

from .models import WatchlistItem


class WatchlistItemSerializer(serializers.ModelSerializer):
    class Meta:
        model = WatchlistItem
        fields = ["symbol", "name", "region", "kind", "currency", "added_at"]
        read_only_fields = ["name", "region", "kind", "currency", "added_at"]
