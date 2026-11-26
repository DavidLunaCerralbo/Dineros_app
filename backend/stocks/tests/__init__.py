from stocks import classification_store

# Ningún test arranca el hilo lector real (iría a Yahoo). Es un interruptor de módulo y no un mock.patch
# para que los tests que hacen addCleanup(mock.patch.stopall) no lo deshagan.
classification_store.READER_ENABLED = False
