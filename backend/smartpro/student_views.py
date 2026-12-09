import os

from django.db import connection
from rest_framework import serializers
from rest_framework.exceptions import PermissionDenied
from rest_framework.decorators import api_view
from rest_framework.response import Response

from .students import read_student, StudentServiceUnavailable
from .staff import _execute


def private_response(data, *, status=200):
    response = Response(data, status=status)
    response['Cache-Control'] = 'no-store'
    response['Vary'] = 'Authorization, X-Demo-User'
    return response


@api_view(['GET'])
def profile(request):
    return private_response(read_student(request.user.id))


@api_view(['GET'])
def offerings(request):
    return private_response(read_student(
        request.user.id, offerings=True, cursor=request.query_params.get('cursor')))

@api_view(['GET'])
def home(request):
    if getattr(request.user, 'role', None) != 'Student':
        raise PermissionDenied('Current Student responsibility required')
    if any(os.getenv('SMARTPRO_' + gate + '_API') != 'YES'
           for gate in ('CURRICULUM', 'PROJECT', 'MEMBERSHIP', 'DOCUMENT', 'COURSE')):
        raise StudentServiceUnavailable()
    preferred = request.query_params.get('preferredOffering')
    if preferred is not None:
        preferred = serializers.UUIDField().run_validation(preferred)
    # An old schema is a supported rollout/rollback state, not an empty Home.
    with connection.cursor() as db:
        db.execute("SELECT to_regprocedure('public.smartpro_student_home(uuid,text,uuid)') IS NOT NULL")
        installed = db.fetchone()[0]
    if not installed:
        return private_response({'projectionUnavailable': True}, status=503)
    return private_response(_execute(
        'SELECT public.smartpro_student_home(%s,%s,%s)',
        (request.user.id, request.user.role, preferred)))
