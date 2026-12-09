"""Scoped PRC progress, appointments and recording of collective decisions."""
import os

from rest_framework import serializers
from rest_framework.decorators import api_view

from .course_views import enabled
from .staff import StaffUnavailable, _execute, staff_sql_command
from .student_views import private_response


def available():
    enabled()
    if os.getenv('SMARTPRO_DOCUMENT_API') != 'YES':
        raise StaffUnavailable('PRC progress requires the document service')
    if not _execute("SELECT to_regprocedure('public.smartpro_prc_project_status(uuid,uuid,text)') IS NOT NULL", ()):
        raise StaffUnavailable('PRC progress is not available in this environment')


@api_view(['GET'])
def offering(request, offering_id):
    available()
    page = serializers.IntegerField(min_value=1, max_value=99999999).run_validation(
        request.query_params.get('page', 1))
    query = serializers.CharField(max_length=120, allow_blank=True).run_validation(request.query_params.get('q', ''))
    state = serializers.ChoiceField(['all','awaiting','modification','rejected','approved','outstanding']).run_validation(request.query_params.get('state', 'all'))
    sort = serializers.ChoiceField(['recent','title']).run_validation(request.query_params.get('sort', 'recent'))
    if _execute("SELECT to_regprocedure('public.smartpro_prc_queue(uuid,uuid,text,integer,text,text,text)') IS NOT NULL", ()):
        return private_response(_execute(
            'SELECT public.smartpro_prc_queue(%s,%s,%s,%s,%s,%s,%s)',
            (request.user.id, offering_id, request.user.role, page, query, state, sort)))
    # Earlier owner-installed schemas retain their original read contract.
    # Never pretend that filtering the current page is an offering-wide search.
    result = _execute('SELECT public.smartpro_prc_offering_status(%s,%s,%s,%s)',
                      (request.user.id, offering_id, request.user.role, page))
    return private_response({**result, 'enhanced': False})


@api_view(['GET'])
def project(request, project_id):
    available()
    return private_response(_execute(
        'SELECT public.smartpro_prc_project_status(%s,%s,%s)',
        (request.user.id, project_id, request.user.role)))


def committee_available():
    available()
    if not _execute("SELECT to_regprocedure('public.smartpro_prc_manage(uuid,uuid,text,jsonb,text)') IS NOT NULL", ()):
        raise StaffUnavailable('Committee workflow is awaiting installation')


@api_view(['GET','POST'])
def guide(request, project_id=None):
    available()
    if not _execute("SELECT to_regprocedure('public.smartpro_team_guide_command(uuid,uuid,text,jsonb,text)') IS NOT NULL", ()):
        raise StaffUnavailable('Guide requests are awaiting installation')
    if request.method=='GET':
        page=serializers.IntegerField(min_value=1,max_value=99999999).run_validation(request.query_params.get('page',1))
        if project_id and request.query_params.get('view') == 'history':
            if not _execute("SELECT to_regprocedure('public.smartpro_guide_history(uuid,uuid,integer)') IS NOT NULL", ()):
                raise StaffUnavailable('Guide request history is awaiting installation')
            return private_response(_execute('SELECT public.smartpro_guide_history(%s,%s,%s)', (request.user.id,project_id,page)))
        if project_id:
            return private_response(_execute('SELECT public.smartpro_guide_choices(%s,%s,%s)',(request.user.id,project_id,page)))
        return private_response(_execute('SELECT public.smartpro_guide_requests(%s,%s)',(request.user.id,page)))
    action=serializers.ChoiceField(['REQUEST','ACCEPT','DECLINE']).run_validation(request.data.get('action'))
    field='facultyId' if action=='REQUEST' else 'requestId'
    body={field:str(serializers.UUIDField().run_validation(request.data.get(field))),'role':request.user.role}
    return private_response(staff_sql_command('SELECT public.smartpro_team_guide_command(%s,%s,%s,%s,%s)',
        request.user.id,project_id,action,body,request.headers.get('Idempotency-Key')))


@api_view(['GET'])
def inbox(request):
    committee_available()
    page = serializers.IntegerField(min_value=1, max_value=99999999).run_validation(request.query_params.get('page', 1))
    return private_response(_execute('SELECT public.smartpro_prc_inbox(%s,%s)', (request.user.id, page)))


@api_view(['GET', 'POST'])
def committee(request, offering_id):
    committee_available()
    if request.method == 'GET':
        return private_response(_execute('SELECT public.smartpro_prc_committee(%s,%s)', (request.user.id, offering_id)))
    action = serializers.ChoiceField(['APPOINT','DESIGNATE','END','RECORD']).run_validation(request.data.get('action'))
    body = {'role': request.user.role}
    fields = {'RECORD': ['attemptId'], 'APPOINT': ['facultyId'], 'END': ['facultyId','memberId'],
              'DESIGNATE': ['facultyId','memberId']}[action]
    for field in fields:
        body[field] = str(serializers.UUIDField().run_validation(request.data.get(field)))
    if action == 'DESIGNATE' and request.data.get('expectedTerm'):
        body['expectedTerm'] = str(serializers.UUIDField().run_validation(request.data['expectedTerm']))
    if action == 'RECORD':
        body['outcome'] = serializers.ChoiceField(['APPROVE','REQUEST_MODIFICATION','REJECT']).run_validation(request.data.get('outcome'))
        body['expectedVersion'] = serializers.IntegerField(min_value=1).run_validation(request.data.get('expectedVersion'))
        body['comment'] = serializers.CharField(max_length=4000,allow_blank=True).run_validation(request.data.get('comment',''))
    return private_response(staff_sql_command('SELECT public.smartpro_prc_manage(%s,%s,%s,%s,%s)',
        request.user.id, offering_id, action, body, request.headers.get('Idempotency-Key')))
